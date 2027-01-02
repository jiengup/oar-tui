import type { AuthStatus, ListModelsResult, LoginOptions, LoginResult, Session } from "@botiverse/oar";
import type { AvailableInstallation, Runtime } from "@botiverse/oar/capabilities";
import { initialSessionView, initialTaskState, type SessionView, type TaskMap } from "@botiverse/oar/observe";
import {
  createSessionCache, createSessionIndexStore, createSessionStatusStore, isSameSessionStatusMap,
  mergeUserPreferences, type ApprovalPolicy, type SessionStatusMap, type StoredSessionRecord,
  type UserPreferences,
} from "../storage/index.js";
import { describeEffectiveCapabilities } from "./capabilities.js";
import { createDefaultRuntimeCatalog } from "./catalog.js";
import { createLoginFlowController } from "./login-flow.js";
import { createSessionActions } from "./session-actions.js";
import {
  attachLiveSession, connectResumedSession, createInstallationCache, findForeignActiveOwner,
  isOccupancyErrorCleared, loadSessionHistory, openFreshSession, persistSessionStatus,
  probeRuntimeSummary, startSessionStatusWatch, type LiveSessionAttachment,
} from "./session-bridge.js";
import {
  SerialQueue, classifyOpenError, type HostController, type HostControllerOptions,
  type HostError, type HostListener, type HostSnapshot, type OpenNewSessionInput,
  type ResumeSessionInput, type RuntimeProbeSummary,
} from "./types.js";

const DEFAULT_STALL_AFTER_MS = 20_000;

export function createHostController(options: HostControllerOptions = {}): HostController {
  const catalog = options.catalog ?? createDefaultRuntimeCatalog();
  const store = options.store ?? createSessionIndexStore(options.stateDir);
  const statusStore = options.statusStore ?? createSessionStatusStore({ stateDir: store.stateDir });
  const cache = options.cache ?? createSessionCache({ stateDir: store.stateDir });
  const stallAfterMs = options.stallAfterMs ?? DEFAULT_STALL_AFTER_MS;
  const recorderName = options.recorderName ?? "oar-tui";
  const loginFlow = createLoginFlowController();
  const serial = new SerialQueue();

  const listeners = new Set<HostListener>();
  const statusWatchStoppers = new Set<() => void>();
  const installationCache = createInstallationCache();
  let activeAttachment: LiveSessionAttachment | null = null;

  let snapshot: HostSnapshot = {
    mode: "idle", runtimeId: null, activeRecord: null,
    view: initialSessionView(), tasks: initialTaskState().tasks,
    capabilities: null, stall: null, error: null,
    preferences: store.readPreferences(), sessions: store.listSessions(),
    sessionStatuses: statusStore.listStatuses(), runtimes: [], loginFlow: loginFlow.getState(),
  };

  const emit = (patch: Partial<HostSnapshot>): void => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) { listener(snapshot); }
  };

  loginFlow.subscribe((loginState) => { emit({ loginFlow: loginState }); });

  const requireRuntime = (runtimeId: string): Runtime => {
    const runtime = catalog.get(runtimeId);
    if (runtime === undefined) {
      const error: HostError = { kind: "runtime_not_found", message: `Unknown runtime: ${runtimeId}`, runtimeId };
      emit({ error });
      throw new Error(error.message);
    }
    return runtime;
  };

  const resolveAvailableInstallation = async (runtime: Runtime): Promise<AvailableInstallation> => {
    const inst = await installationCache.resolveAvailable(runtime, (error) => { emit({ error }); });
    return inst;
  };

  const teardownActive = async (reason: string): Promise<void> => {
    const current = activeAttachment;
    activeAttachment = null;
    if (current !== null) { await current.teardown(reason); }
  };

  const mountLiveSession = (
    runtime: Runtime,
    installation: AvailableInstallation,
    session: Session,
    record: StoredSessionRecord,
    baseView: SessionView,
    baseTasks: TaskMap,
    openIndex: number,
  ): StoredSessionRecord => {
    const attachment = attachLiveSession({
      runtime, session, record, baseView, baseTasks, openIndex,
      store, recorderName, stallAfterMs,
      onUpdate(update): void {
        const nextStatuses = persistSessionStatus(statusStore, snapshot.sessionStatuses, record.id, update.statusView, false);
        emit({ view: update.view, tasks: update.tasks, stall: null, ...(nextStatuses === undefined ? {} : { sessionStatuses: nextStatuses }) });
      },
      onStall(info): void { emit({ stall: info }); },
      onVoyageFinalized(finalized): void {
        cache.set(finalized.record.id, finalized.record.voyageFiles, { view: finalized.view, tasks: finalized.tasks });
        const nextStatuses = persistSessionStatus(statusStore, snapshot.sessionStatuses, finalized.record.id, finalized.statusView, true);
        if (nextStatuses !== undefined) { emit({ sessionStatuses: nextStatuses }); }
      },
    });
    activeAttachment = attachment;
    const current = attachment.getCurrentState();
    const nextPrefs: UserPreferences = {
      ...snapshot.preferences, defaultRuntimeId: runtime.id, lastSessionId: attachment.updatedRecord.id,
    };
    store.writePreferences(nextPrefs);
    const nextStatuses = persistSessionStatus(statusStore, snapshot.sessionStatuses, attachment.updatedRecord.id, current.statusView, false);
    emit({
      mode: "live", runtimeId: runtime.id, activeRecord: attachment.updatedRecord,
      view: current.view, tasks: current.tasks,
      capabilities: describeEffectiveCapabilities(runtime, installation, session),
      stall: null, error: null, preferences: nextPrefs, sessions: store.listSessions(),
      ...(nextStatuses === undefined ? {} : { sessionStatuses: nextStatuses }),
    });
    return attachment.updatedRecord;
  };

  const actions = createSessionActions({
    getSession: (): Session | null => activeAttachment?.session ?? null,
    hasReportedEffort: () => activeAttachment?.hasReportedEffort() ?? false,
    getSnapshot: (): HostSnapshot => snapshot,
    store,
    emit,
  });

  const syncStatuses = (): SessionStatusMap => {
    const next = statusStore.listStatuses();
    const clearError = isOccupancyErrorCleared(statusStore, snapshot.error);
    const changed = !isSameSessionStatusMap(snapshot.sessionStatuses, next);
    if (changed || clearError) { emit({ ...(changed ? { sessionStatuses: next } : {}), ...(clearError ? { error: null } : {}) }); }
    return snapshot.sessionStatuses;
  };

  return {
    catalog,
    store,
    statusStore,
    cache,
    loginFlow,
    ...actions,
    getSnapshot: (): HostSnapshot => snapshot,
    subscribe: (listener: HostListener): (() => void) => {
      listeners.add(listener);
      return (): void => {
        listeners.delete(listener);
      };
    },

    probeRuntimes: async (): Promise<readonly RuntimeProbeSummary[]> => {
      const ordered = catalog.list();
      const partialById = new Map<string, RuntimeProbeSummary>();
      const emitIncremental = (): void => {
        emit({ runtimes: ordered.flatMap((rt) => { const s = partialById.get(rt.id); return s === undefined ? [] : [s]; }) });
      };
      const results = await Promise.all(
        ordered.map(async (rt) => {
          const summary = await probeRuntimeSummary(rt, installationCache.available, installationCache.probeCoalesced, (p) => { partialById.set(rt.id, p); emitIncremental(); });
          return summary;
        }),
      );
      emit({ runtimes: results });
      return results;
    },

    checkAuth: async (runtimeId: string): Promise<AuthStatus> => {
      const runtime = requireRuntime(runtimeId);
      const installation = await resolveAvailableInstallation(runtime);
      if (runtime.authStatus === undefined) { return { kind: "unknown", detail: "Runtime does not expose authStatus." }; }
      const status = await runtime.authStatus(installation);
      emit({ runtimes: snapshot.runtimes.map((e) => (e.id === runtimeId ? { ...e, authStatus: status } : e)) });
      return status;
    },
    startLogin: async (runtimeId: string, loginOptions?: LoginOptions): Promise<LoginResult> => {
      const runtime = requireRuntime(runtimeId);
      const installation = await resolveAvailableInstallation(runtime);
      const result = await loginFlow.start(runtime, installation, loginOptions);
      if (result.kind === "logged_in" && runtime.authStatus !== undefined) {
        try {
          const status = await runtime.authStatus(installation);
          emit({ runtimes: snapshot.runtimes.map((e) => (e.id === runtimeId ? { ...e, authStatus: status } : e)) });
        } catch { /* Best-effort refresh after login completion. */ }
      }
      return result;
    },
    listModels: async (runtimeId: string, cwd: string): Promise<ListModelsResult> => {
      const runtime = requireRuntime(runtimeId);
      const installation = await resolveAvailableInstallation(runtime);
      if (runtime.listModels === undefined) { return { kind: "unsupported", reason: `${runtime.brand.name} does not expose listModels.` }; }
      const result = await runtime.listModels(installation, { cwd });
      return result;
    },

    openNewSession: async (input: OpenNewSessionInput): Promise<StoredSessionRecord> => {
      const result = await serial.run(async () => {
        const runtime = requireRuntime(input.runtimeId);
        const installation = await resolveAvailableInstallation(runtime);
        await teardownActive("switch_session");
        try {
          const opened = await openFreshSession(runtime, installation, input, snapshot.preferences.approvalPolicy);
          return mountLiveSession(runtime, installation, opened.session, opened.record, opened.baseView, opened.baseTasks, 0);
        } catch (error) {
          emit({ mode: "idle", error: classifyOpenError(error, runtime.id) });
          throw error;
        }
      });
      return result;
    },

    resumeStoredSession: async (input: ResumeSessionInput): Promise<StoredSessionRecord> => {
      const result = await serial.run(async () => {
        const stored = store.getSession(input.storedId);
        if (stored === undefined) {
          const error: HostError = { kind: "session_not_found", message: `Stored session not found: ${input.storedId}` };
          emit({ error });
          throw new Error(error.message);
        }

        const runtime = requireRuntime(stored.runtimeId);
        const foreignOwner = findForeignActiveOwner(statusStore, stored.id);
        if (foreignOwner !== undefined) {
          const error: HostError = {
            kind: "session_unavailable", runtimeId: runtime.id, sessionId: stored.id,
            message: `Session is currently ${foreignOwner.label.toLowerCase()} in another process (PID ${String(foreignOwner.ownerPid)}).`,
          };
          const nextStatuses = statusStore.listStatuses();
          emit({ error, ...(isSameSessionStatusMap(snapshot.sessionStatuses, nextStatuses) ? {} : { sessionStatuses: nextStatuses }) });
          throw new Error(error.message);
        }
        const previous = activeAttachment;
        const isSameSession = previous?.updatedRecord.id === stored.id;
        if (isSameSession) { await teardownActive("resume_session"); } else { activeAttachment = null; }
        const hydrated = loadSessionHistory(cache, stored);
        emit({
          mode: "resuming", runtimeId: runtime.id, activeRecord: stored,
          view: hydrated.view, tasks: hydrated.tasks, capabilities: null, stall: null, error: null,
        });
        if (!isSameSession && previous !== null) { await previous.teardown("resume_session"); }

        let installation: AvailableInstallation | null = null;
        try {
          installation = await resolveAvailableInstallation(runtime);
        } catch (error) {
          emit({
            mode: "readonly_replay", runtimeId: runtime.id, activeRecord: stored,
            view: hydrated.view, tasks: hydrated.tasks, capabilities: null, stall: null,
            error: {
              kind: "runtime_unavailable",
              message: error instanceof Error ? error.message : String(error),
              runtimeId: runtime.id,
            },
          });
          return stored;
        }

        const targetCwd = input.overrideCwd ?? stored.cwd;
        const outcome = await connectResumedSession(runtime, installation, stored, targetCwd, snapshot.preferences.approvalPolicy);
        if (outcome.ok) {
          return mountLiveSession(
            runtime, installation, outcome.session, { ...stored, cwd: targetCwd },
            hydrated.view, hydrated.tasks, stored.voyageFiles.length,
          );
        }
        emit({
          mode: "readonly_replay", runtimeId: runtime.id, activeRecord: stored,
          view: hydrated.view, tasks: hydrated.tasks,
          capabilities: describeEffectiveCapabilities(runtime, installation),
          stall: null, error: classifyOpenError(outcome.error, runtime.id, stored.cwd),
        });
        return stored;
      });
      return result;
    },

    setApprovalPolicy: (policy: ApprovalPolicy): void => {
      const next = mergeUserPreferences(snapshot.preferences, { approvalPolicy: policy });
      store.writePreferences(next);
      emit({ preferences: next });
    },
    updatePreferences: (patch: Partial<UserPreferences>): void => {
      const next = mergeUserPreferences(snapshot.preferences, patch);
      store.writePreferences(next);
      emit({ preferences: next });
    },
    refreshSessionStatuses: syncStatuses,
    watchSessionStatuses: (watchOptions?: { readonly livenessIntervalMs?: number }): (() => void) => {
      const stop = startSessionStatusWatch(statusStore, () => { syncStatuses(); }, watchOptions?.livenessIntervalMs);
      const cleanup = (): void => { statusWatchStoppers.delete(cleanup); stop(); };
      statusWatchStoppers.add(cleanup);
      return cleanup;
    },
    dispose: async (reason = "host_dispose"): Promise<void> => {
      await serial.run(async () => {
        for (const stop of statusWatchStoppers) { stop(); }
        loginFlow.cancel(); await teardownActive(reason); statusStore.clearOwnedActiveStatuses(process.pid);
        emit({ mode: "idle", capabilities: null, stall: null, sessionStatuses: statusStore.listStatuses() });
      });
    },
  };
}
