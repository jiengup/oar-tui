import type { RunningPhase, SessionView } from "@botiverse/oar/observe";
import {
  isActiveStatusKind,
  isSameSessionStatus,
  type SessionStatusKind,
  type SessionStatusMap,
  type SessionStatusStore,
  type SessionStatusSummary,
} from "../storage/index.js";

const DEFAULT_STATUS_LIVENESS_INTERVAL_MS = 2000;

export interface DeriveSessionStatusOptions {
  readonly ownerPid?: number;
  readonly updatedAt?: string;
  /** When true, active running/waiting states settle to idle (preserving failed outcomes). */
  readonly settled?: boolean;
}

function mapRunningPhase(phase: RunningPhase): {
  readonly kind: SessionStatusKind;
  readonly label: string;
} {
  if (typeof phase === "object") {
    return { kind: "tool_calling", label: "Tool" };
  }
  if (phase === "responding") {
    return { kind: "responding", label: "Responding" };
  }
  if (phase === "compacting") {
    return { kind: "compacting", label: "Compacting" };
  }
  return { kind: "thinking", label: "Thinking" };
}

export function deriveSessionStatus(
  view: SessionView,
  options: DeriveSessionStatusOptions = {},
): SessionStatusSummary {
  const updatedAt = options.updatedAt ?? new Date().toISOString();

  if (options.settled === true) {
    if (view.status.kind === "idle" && view.status.lastTurnOutcome?.kind === "failed") {
      return { kind: "failed", label: "Failed", updatedAt };
    }
    return { kind: "idle", label: "Idle", updatedAt };
  }

  const ownerField = options.ownerPid === undefined ? {} : { ownerPid: options.ownerPid };

  if (view.pendingRequests.length > 0) {
    return { kind: "waiting_input", label: "Waiting", updatedAt, ...ownerField };
  }

  if (view.status.kind === "idle") {
    if (view.status.lastTurnOutcome?.kind === "failed") {
      return { kind: "failed", label: "Failed", updatedAt };
    }
    return { kind: "idle", label: "Idle", updatedAt };
  }

  if (view.status.stop !== undefined) {
    return { kind: "stopping", label: "Stopping", updatedAt, ...ownerField };
  }
  const mapped = mapRunningPhase(view.status.phase);
  return { kind: mapped.kind, label: mapped.label, updatedAt, ...ownerField };
}

export function persistSessionStatus(
  statusStore: SessionStatusStore,
  currentStatuses: SessionStatusMap,
  sessionId: string,
  view: SessionView,
  settled: boolean,
): SessionStatusMap | undefined {
  const options: DeriveSessionStatusOptions = settled
    ? { settled: true }
    : { ownerPid: process.pid };
  const nextSummary = deriveSessionStatus(view, options);
  if (isSameSessionStatus(currentStatuses[sessionId], nextSummary)) {
    return undefined;
  }
  statusStore.setStatus(sessionId, nextSummary);
  return { ...currentStatuses, [sessionId]: nextSummary };
}

export function findForeignActiveOwner(
  statusStore: SessionStatusStore,
  sessionId: string,
  currentPid = process.pid,
): SessionStatusSummary | undefined {
  const summary = statusStore.getStatus(sessionId);
  if (
    summary !== undefined &&
    isActiveStatusKind(summary.kind) &&
    summary.ownerPid !== undefined &&
    summary.ownerPid !== currentPid
  ) {
    return summary;
  }
  return undefined;
}

export function isOccupancyErrorCleared(
  statusStore: SessionStatusStore,
  error: { readonly kind: string; readonly sessionId?: string } | null,
): boolean {
  return (
    error?.kind === "session_unavailable" &&
    error.sessionId !== undefined &&
    findForeignActiveOwner(statusStore, error.sessionId) === undefined
  );
}

export function startSessionStatusWatch(
  statusStore: SessionStatusStore,
  onRefresh: () => void,
  livenessIntervalMs = DEFAULT_STATUS_LIVENESS_INTERVAL_MS,
): () => void {
  onRefresh();
  const stopFsWatch = statusStore.watch(onRefresh);
  const interval = setInterval(onRefresh, Math.max(50, livenessIntervalMs));
  interval.unref();
  let stopped = false;
  return (): void => {
    if (stopped) {
      return;
    }
    stopped = true;
    stopFsWatch();
    clearInterval(interval);
  };
}
