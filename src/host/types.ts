import type {
  AnswerApprovalOutcome,
  AnswerQuestionOutcome,
  ApprovalDecision,
  AuthStatus,
  CompactionOutcome,
  ControlOutcome,
  DeliverResult,
  InstallationSnapshot,
  ListModelsResult,
  LoginOptions,
  LoginResult,
  SessionConfiguration,
  UserQuestionAnswer,
} from "@botiverse/oar";
import type { Runtime } from "@botiverse/oar/capabilities";
import type { SessionView, StallInfo, TaskMap } from "@botiverse/oar/observe";
import type { SuggestedVersionAdvice } from "@botiverse/oar/suggested-versions";
import type {
  ApprovalPolicy,
  SessionCacheStore,
  SessionIndexStore,
  SessionStatusMap,
  SessionStatusStore,
  StoredSessionRecord,
  UserPreferences,
} from "../storage/index.js";
import type { EffectiveCapabilities } from "./capabilities.js";
import type { RuntimeCatalog } from "./catalog.js";
import type { LoginFlowController, LoginFlowState } from "./login-flow.js";

export interface RuntimeProbeSummary {
  readonly id: string;
  readonly name: string;
  readonly minVersion?: string;
  readonly installation: InstallationSnapshot;
  readonly versionAdvice?: SuggestedVersionAdvice;
  readonly authStatus?: AuthStatus;
}

export type HostErrorKind =
  | "runtime_not_found"
  | "runtime_unavailable"
  | "resume_cwd_mismatch"
  | "session_unavailable"
  | "session_not_found"
  | "open_failed";

export interface HostError {
  readonly kind: HostErrorKind;
  readonly message: string;
  readonly runtimeId?: string;
  readonly sessionId?: string;
  readonly expectedCwd?: string;
}

export type SessionConnectionMode = "idle" | "resuming" | "live" | "readonly_replay";

export interface HostSnapshot {
  readonly mode: SessionConnectionMode;
  readonly runtimeId: string | null;
  readonly activeRecord: StoredSessionRecord | null;
  readonly view: SessionView;
  readonly tasks: TaskMap;
  readonly capabilities: EffectiveCapabilities | null;
  readonly stall: StallInfo | null;
  readonly error: HostError | null;
  readonly preferences: UserPreferences;
  readonly sessions: readonly StoredSessionRecord[];
  readonly sessionStatuses: SessionStatusMap;
  readonly runtimes: readonly RuntimeProbeSummary[];
  readonly loginFlow: LoginFlowState;
}

export interface OpenNewSessionInput {
  readonly runtimeId: string;
  readonly cwd: string;
  readonly model?: string;
  readonly effort?: string;
  readonly serviceTier?: string;
  readonly title?: string;
}

export interface ResumeSessionInput {
  readonly storedId: string;
  readonly overrideCwd?: string;
}

export interface HostControllerOptions {
  readonly catalog?: RuntimeCatalog;
  readonly store?: SessionIndexStore;
  readonly statusStore?: SessionStatusStore;
  readonly cache?: SessionCacheStore;
  readonly stateDir?: string;
  readonly stallAfterMs?: number;
  readonly recorderName?: string;
}

export type HostListener = (snapshot: HostSnapshot) => void;

export interface HostController {
  readonly catalog: RuntimeCatalog;
  readonly store: SessionIndexStore;
  readonly statusStore: SessionStatusStore;
  readonly cache: SessionCacheStore;
  readonly loginFlow: LoginFlowController;
  readonly getSnapshot: () => HostSnapshot;
  readonly subscribe: (listener: HostListener) => () => void;
  readonly probeRuntimes: () => Promise<readonly RuntimeProbeSummary[]>;
  readonly checkAuth: (runtimeId: string) => Promise<AuthStatus>;
  readonly startLogin: (runtimeId: string, options?: LoginOptions) => Promise<LoginResult>;
  readonly listModels: (runtimeId: string, cwd: string) => Promise<ListModelsResult>;
  readonly openNewSession: (input: OpenNewSessionInput) => Promise<StoredSessionRecord>;
  readonly resumeStoredSession: (input: ResumeSessionInput) => Promise<StoredSessionRecord>;
  readonly deliverInput: (text: string) => Promise<DeliverResult>;
  readonly withdrawInput: (inputId: string) => Promise<ControlOutcome | null>;
  readonly abortTurn: () => Promise<ControlOutcome | null>;
  readonly compactSession: () => Promise<CompactionOutcome | null>;
  readonly stopSubagentTask: (taskId: string) => Promise<ControlOutcome | null>;
  readonly configureSession: (config: SessionConfiguration) => Promise<ControlOutcome | null>;
  readonly answerApproval: (
    requestId: string,
    decision: ApprovalDecision,
  ) => Promise<AnswerApprovalOutcome | null>;
  readonly answerQuestion: (
    requestId: string,
    answer: UserQuestionAnswer,
  ) => Promise<AnswerQuestionOutcome | null>;
  readonly setApprovalPolicy: (policy: ApprovalPolicy) => void;
  readonly updatePreferences: (patch: Partial<UserPreferences>) => void;
  readonly refreshSessionStatuses: () => SessionStatusMap;
  readonly watchSessionStatuses: (options?: { readonly livenessIntervalMs?: number }) => () => void;
  readonly dispose: (reason?: string) => Promise<void>;
}

const TITLE_MAX_CHARS = 72;

const noop = (): void => {
  // Initial placeholder replaced synchronously inside Promise executor.
};

export class SerialQueue {
  private tail: Promise<void> = Promise.resolve();

  async run<T>(work: () => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release: () => void = noop;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });

    await previous;
    try {
      const result = await work();
      return result;
    } finally {
      release();
    }
  }
}

export function classifyOpenError(
  error: unknown,
  runtimeId: string,
  expectedCwd?: string,
): HostError {
  const message = error instanceof Error ? error.message : String(error);
  const name = error instanceof Error ? error.name : "";

  if (name === "ResumeCwdError") {
    return {
      kind: "resume_cwd_mismatch",
      message,
      runtimeId,
      ...(expectedCwd === undefined ? {} : { expectedCwd }),
    };
  }
  if (name === "SessionUnavailableError") {
    return { kind: "session_unavailable", message, runtimeId };
  }
  if (name === "SessionNotFoundError") {
    return { kind: "session_not_found", message, runtimeId };
  }
  return { kind: "open_failed", message, runtimeId };
}

export function deriveTitleFromPrompt(text: string): string {
  const firstLine = text.trim().split("\n", 1)[0]?.trim() ?? "";
  if (firstLine.length === 0) {
    return "Untitled session";
  }
  if (firstLine.length <= TITLE_MAX_CHARS) {
    return firstLine;
  }
  return `${firstLine.slice(0, TITLE_MAX_CHARS - 1)}…`;
}

export async function probeInstallation(runtime: Runtime): Promise<InstallationSnapshot> {
  if (runtime.installation === undefined) {
    return { kind: "available", via: "bundled" };
  }
  const snapshot = await runtime.installation();
  return snapshot;
}

export function installationUnavailableReason(installation: InstallationSnapshot): string {
  if (installation.kind === "not_found") {
    return "executable not found on PATH";
  }
  if (installation.kind === "unsupported") {
    return installation.reason;
  }
  return "available";
}
