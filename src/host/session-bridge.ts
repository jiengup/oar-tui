import { randomUUID } from "node:crypto";
import type {
  InstallationSnapshot,
  RawEvent,
  Session,
  Unsubscribe,
  VoyageRecorder,
} from "@botiverse/oar";
import type { AvailableInstallation, Runtime } from "@botiverse/oar/capabilities";
import {
  initialSessionView,
  initialTaskState,
  observeStalls,
  reduceSessionView,
  reduceTaskState,
  type SessionView,
  type StallInfo,
  type TaskMap,
  type TaskState,
} from "@botiverse/oar/observe";
import { checkSuggestedVersion } from "@botiverse/oar/suggested-versions";
import {
  openVoyageRecorder,
  replayVoyages,
  voyageFilePath,
  type ApprovalPolicy,
  type ReplayedVoyage,
  type SessionCacheStore,
  type SessionIndexStore,
  type StoredSessionRecord,
} from "../storage/index.js";
import { buildSessionOptions } from "./capabilities.js";
import {
  probeInstallation,
  type OpenNewSessionInput,
  type RuntimeProbeSummary,
} from "./types.js";

export { createInstallationCache, type InstallationCache } from "./installation-cache.js";
export {
  findForeignActiveOwner,
  isOccupancyErrorCleared,
  persistSessionStatus,
  startSessionStatusWatch,
} from "./session-status.js";

export interface LiveSessionState {
  readonly view: SessionView;
  readonly statusView: SessionView;
  readonly tasks: TaskMap;
}

export interface LiveSessionAttachment {
  readonly session: Session;
  readonly hasReportedEffort: () => boolean;
  readonly getCurrentState: () => LiveSessionState;
  readonly updatedRecord: StoredSessionRecord;
  readonly teardown: (reason: string) => Promise<void>;
}

export interface AttachSessionParams {
  readonly runtime: Runtime;
  readonly session: Session;
  readonly record: StoredSessionRecord;
  readonly baseView: SessionView;
  readonly baseTasks: TaskMap;
  readonly openIndex: number;
  readonly store: SessionIndexStore;
  readonly recorderName: string;
  readonly stallAfterMs: number;
  readonly onUpdate: (update: LiveSessionState) => void;
  readonly onStall: (info: StallInfo) => void;
  readonly onVoyageFinalized?: (finalized: {
    readonly record: StoredSessionRecord;
    readonly view: SessionView;
    readonly statusView: SessionView;
    readonly tasks: TaskMap;
  }) => void;
}

export function attachLiveSession(params: AttachSessionParams): LiveSessionAttachment {
  const voyagePath = voyageFilePath(params.store.stateDir, params.record.id, params.openIndex);
  const voyage: VoyageRecorder = openVoyageRecorder(voyagePath, {
    runtime: params.runtime.id,
    ...(params.record.model === undefined ? {} : { model: params.record.model }),
    ...(params.record.effort === undefined ? {} : { effort: params.record.effort }),
    ...(params.record.serviceTier === undefined ? {} : { serviceTier: params.record.serviceTier }),
    cwd: params.record.cwd,
    sessionId: params.session.id,
    startedAt: Date.now(),
    recorder: params.recorderName,
  });

  const updatedRecord: StoredSessionRecord = {
    ...params.record,
    nativeSessionId: params.session.id,
    updatedAt: new Date().toISOString(),
    voyageFiles: [...params.record.voyageFiles, voyagePath],
  };
  params.store.upsertSession(updatedRecord);

  const streamId = `open-${String(params.openIndex)}`;
  let liveView = params.baseView;
  // Derive live status & pending requests exclusively from this connection's stream so stale
  // active state (or terminal `released` flags) from a prior voyage never sticks on this process.
  let liveStatusView: SessionView =
    params.baseView.status.kind === "idle" &&
    params.baseView.status.lastTurnOutcome?.kind === "failed"
      ? {
          ...initialSessionView(params.session.id),
          status: { kind: "idle", lastTurnOutcome: params.baseView.status.lastTurnOutcome },
        }
      : initialSessionView(params.session.id);
  let liveTaskState: TaskState = { ...initialTaskState(), tasks: params.baseTasks };
  let reportedEffort = false;
  let disposed = false;

  const composeView = (): SessionView => ({
    ...liveView,
    status: liveStatusView.status,
    pendingRequests: liveStatusView.pendingRequests,
  });

  const unsubEvents: Unsubscribe = params.session.rawEvents(
    (rawRecord: RawEvent): void => {
      if (disposed) {
        return;
      }
      voyage.record(rawRecord);
      if (!reportedEffort && rawRecord.kind === "frame" && rawRecord.sessionId === params.session.id &&
        rawRecord.agentPath.length === 0 && rawRecord.body.events.some((event) => event.kind === "effort")) {
        reportedEffort = true;
      }
      liveView = reduceSessionView(liveView, rawRecord, streamId);
      liveStatusView = reduceSessionView(liveStatusView, rawRecord, streamId);
      liveTaskState = reduceTaskState(liveTaskState, rawRecord);
      params.onUpdate({ view: composeView(), statusView: liveStatusView, tasks: liveTaskState.tasks });
    },
    { sessionId: params.session.id, afterSeq: -1 },
  );

  const unsubStalls: Unsubscribe = observeStalls(params.session, {
    stallAfterMs: params.stallAfterMs,
    onStall(info: StallInfo): void {
      if (!disposed) {
        params.onStall(info);
      }
    },
  });

  return {
    session: params.session,
    hasReportedEffort: () => reportedEffort,
    getCurrentState: (): LiveSessionState => ({
      view: composeView(),
      statusView: liveStatusView,
      tasks: liveTaskState.tasks,
    }),
    updatedRecord,
    teardown: async (reason: string): Promise<void> => {
      if (disposed) {
        return;
      }
      disposed = true;
      unsubStalls();
      unsubEvents();
      voyage.end(reason);
      params.onVoyageFinalized?.({
        record: updatedRecord,
        view: composeView(),
        statusView: liveStatusView,
        tasks: liveTaskState.tasks,
      });
      await params.session.dispose();
    },
  };
}

export async function openFreshSession(
  runtime: Runtime,
  installation: AvailableInstallation,
  input: OpenNewSessionInput,
  approvalPolicy: ApprovalPolicy,
): Promise<{
  readonly session: Session;
  readonly record: StoredSessionRecord;
  readonly baseView: SessionView;
  readonly baseTasks: TaskMap;
}> {
  const sessionOptions = buildSessionOptions(runtime, installation, {
    cwd: input.cwd,
    ...(input.model === undefined ? {} : { model: input.model }),
    ...(input.effort === undefined ? {} : { effort: input.effort }),
    ...(input.serviceTier === undefined ? {} : { serviceTier: input.serviceTier }),
    approvalPolicy,
  });
  const session = await runtime.session(installation, sessionOptions);
  const now = new Date().toISOString();
  const record: StoredSessionRecord = {
    id: randomUUID(),
    runtimeId: runtime.id,
    nativeSessionId: session.id,
    cwd: input.cwd,
    title: input.title ?? "New session",
    ...(input.model === undefined ? {} : { model: input.model }),
    ...(input.effort === undefined ? {} : { effort: input.effort }),
    ...(input.serviceTier === undefined ? {} : { serviceTier: input.serviceTier }),
    createdAt: now,
    updatedAt: now,
    voyageFiles: [],
  };
  return {
    session,
    record,
    baseView: initialSessionView(),
    baseTasks: initialTaskState().tasks,
  };
}

export function loadSessionHistory(
  cache: SessionCacheStore,
  stored: StoredSessionRecord,
): ReplayedVoyage {
  const cached = cache.get(stored.id, stored.voyageFiles);
  if (cached.hit) {
    return cached.value;
  }
  const replayed = replayVoyages(stored.voyageFiles);
  cache.set(stored.id, stored.voyageFiles, replayed);
  return replayed;
}

export async function connectResumedSession(
  runtime: Runtime,
  installation: AvailableInstallation,
  stored: StoredSessionRecord,
  targetCwd: string,
  approvalPolicy: ApprovalPolicy,
): Promise<
  | { readonly ok: true; readonly session: Session }
  | { readonly ok: false; readonly error: unknown }
> {
  const sessionOptions = buildSessionOptions(runtime, installation, {
    cwd: targetCwd,
    resume: stored.nativeSessionId,
    ...(stored.model === undefined ? {} : { model: stored.model }),
    ...(stored.effort === undefined ? {} : { effort: stored.effort }),
    ...(stored.serviceTier === undefined ? {} : { serviceTier: stored.serviceTier }),
    approvalPolicy,
  });
  try {
    const session = await runtime.session(installation, sessionOptions);
    return { ok: true, session };
  } catch (error) {
    return { ok: false, error };
  }
}

export async function probeRuntimeSummary(
  runtime: Runtime,
  installations: Map<string, AvailableInstallation>,
  probeInstall: (rt: Runtime) => Promise<InstallationSnapshot> = probeInstallation,
  onPartial?: (summary: RuntimeProbeSummary) => void,
): Promise<RuntimeProbeSummary> {
  const installation = await probeInstall(runtime);
  if (installation.kind !== "available") {
    installations.delete(runtime.id);
    const unavailable: RuntimeProbeSummary = {
      id: runtime.id,
      name: runtime.brand.name,
      ...(runtime.minVersion === undefined ? {} : { minVersion: runtime.minVersion }),
      installation,
    };
    onPartial?.(unavailable);
    return unavailable;
  }
  installations.set(runtime.id, installation);
  const versionAdvice =
    installation.via === "executable" && installation.version !== undefined
      ? checkSuggestedVersion(runtime.id, installation.version)
      : null;
  const baseSummary: RuntimeProbeSummary = {
    id: runtime.id,
    name: runtime.brand.name,
    ...(runtime.minVersion === undefined ? {} : { minVersion: runtime.minVersion }),
    installation,
    ...(versionAdvice === null ? {} : { versionAdvice }),
  };
  onPartial?.(baseSummary);
  const authStatus =
    runtime.authStatus === undefined ? undefined : await runtime.authStatus(installation);
  const fullSummary: RuntimeProbeSummary = {
    ...baseSummary,
    ...(authStatus === undefined ? {} : { authStatus }),
  };
  onPartial?.(fullSummary);
  return fullSummary;
}
