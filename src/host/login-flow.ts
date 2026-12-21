import type {
  LoginOptions,
  LoginResult,
  ProviderLoginEvent,
  ProviderLoginInteraction,
  ProviderLoginPrompt,
} from "@botiverse/oar";
import type { AvailableInstallation, Runtime } from "@botiverse/oar/capabilities";

export type LoginFlowStatus = "idle" | "running" | "awaiting_input" | "completed";

export interface LoginFlowState {
  readonly status: LoginFlowStatus;
  readonly runtimeId: string | null;
  readonly events: readonly ProviderLoginEvent[];
  readonly pendingPrompt: ProviderLoginPrompt | null;
  readonly result: LoginResult | null;
}

export type LoginFlowListener = (state: LoginFlowState) => void;

export interface LoginFlowController {
  readonly getState: () => LoginFlowState;
  readonly subscribe: (listener: LoginFlowListener) => () => void;
  readonly start: (
    runtime: Runtime,
    installation: AvailableInstallation,
    options?: LoginOptions,
  ) => Promise<LoginResult>;
  readonly submitPrompt: (value: string) => boolean;
  readonly cancel: () => void;
  readonly reset: () => void;
}

interface PendingPromptDeferred {
  readonly resolve: (value: string) => void;
  readonly reject: (reason: Error) => void;
  readonly cleanup: () => void;
}

const INITIAL_STATE: LoginFlowState = {
  status: "idle",
  runtimeId: null,
  events: [],
  pendingPrompt: null,
  result: null,
};

export function createLoginFlowController(): LoginFlowController {
  let state: LoginFlowState = INITIAL_STATE;
  let activeAbort: AbortController | null = null;
  let pendingDeferred: PendingPromptDeferred | null = null;
  const listeners = new Set<LoginFlowListener>();

  const emit = (next: LoginFlowState): void => {
    state = next;
    for (const listener of listeners) {
      listener(state);
    }
  };

  const settlePendingWithError = (message: string): void => {
    if (pendingDeferred === null) {
      return;
    }
    const deferred = pendingDeferred;
    pendingDeferred = null;
    deferred.cleanup();
    deferred.reject(new Error(message));
  };

  return {
    getState: (): LoginFlowState => state,

    subscribe: (listener: LoginFlowListener): (() => void) => {
      listeners.add(listener);
      return (): void => {
        listeners.delete(listener);
      };
    },

    start: async (
      runtime: Runtime,
      installation: AvailableInstallation,
      options?: LoginOptions,
    ): Promise<LoginResult> => {
      if (activeAbort !== null) {
        activeAbort.abort();
        settlePendingWithError("Replaced by a new login flow.");
      }

      if (runtime.login === undefined) {
        const unsupported: LoginResult = {
          kind: "unsupported",
          reason: "unsupported_installation",
          detail: `${runtime.brand.name} does not expose an interactive login flow.`,
        };
        emit({
          status: "completed",
          runtimeId: runtime.id,
          events: [],
          pendingPrompt: null,
          result: unsupported,
        });
        return unsupported;
      }

      const abortController = new AbortController();
      activeAbort = abortController;

      emit({
        status: "running",
        runtimeId: runtime.id,
        events: [],
        pendingPrompt: null,
        result: null,
      });

      const interaction: ProviderLoginInteraction = {
        signal: abortController.signal,
        onEvent(event: ProviderLoginEvent): void {
          if (activeAbort !== abortController) {
            return;
          }
          emit({
            ...state,
            events: [...state.events, event],
          });
        },
        async prompt(prompt: ProviderLoginPrompt): Promise<string> {
          if (activeAbort !== abortController) {
            throw new Error("Login flow is no longer active.");
          }
          settlePendingWithError("Superseded by a newer login prompt.");

          const answer = await new Promise<string>((resolve, reject) => {
            const onPromptAbort = (): void => {
              if (pendingDeferred !== null) {
                pendingDeferred = null;
              }
              if (activeAbort === abortController && state.status === "awaiting_input") {
                emit({
                  ...state,
                  status: "running",
                  pendingPrompt: null,
                });
              }
              reject(new Error("Login prompt aborted."));
            };

            const signal = prompt.signal;
            if (signal !== undefined) {
              if (signal.aborted) {
                reject(new Error("Login prompt already aborted."));
                return;
              }
              signal.addEventListener("abort", onPromptAbort, { once: true });
            }

            pendingDeferred = {
              resolve,
              reject,
              cleanup(): void {
                if (signal !== undefined) {
                  signal.removeEventListener("abort", onPromptAbort);
                }
              },
            };

            emit({
              ...state,
              status: "awaiting_input",
              pendingPrompt: prompt,
            });
          });
          return answer;
        },
      };

      try {
        const result = await runtime.login(installation, interaction, options);
        if (activeAbort === abortController) {
          activeAbort = null;
          settlePendingWithError("Login flow finished.");
          emit({
            ...state,
            status: "completed",
            pendingPrompt: null,
            result,
          });
        }
        return result;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const failed: LoginResult = {
          kind: "failed",
          reason: "interaction_failed",
          detail,
        };
        if (activeAbort === abortController) {
          activeAbort = null;
          settlePendingWithError("Login flow failed.");
          emit({
            ...state,
            status: "completed",
            pendingPrompt: null,
            result: failed,
          });
        }
        return failed;
      }
    },

    submitPrompt: (value: string): boolean => {
      if (pendingDeferred === null) {
        return false;
      }
      const deferred = pendingDeferred;
      pendingDeferred = null;
      deferred.cleanup();
      if (state.status === "awaiting_input") {
        emit({
          ...state,
          status: "running",
          pendingPrompt: null,
        });
      }
      deferred.resolve(value);
      return true;
    },

    cancel: (): void => {
      if (activeAbort !== null) {
        const current = activeAbort;
        activeAbort = null;
        current.abort();
      }
      settlePendingWithError("Login cancelled by user.");
    },

    reset: (): void => {
      if (activeAbort !== null) {
        const current = activeAbort;
        activeAbort = null;
        current.abort();
      }
      settlePendingWithError("Login reset.");
      emit(INITIAL_STATE);
    },
  };
}
