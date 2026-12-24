import type { RunningPhase, SessionView } from "@botiverse/oar/observe";
import type {
  SessionStatusKind,
  SessionStatusMap,
  SessionStatusStore,
  SessionStatusSummary,
} from "../storage/index.js";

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
  const persistedChanged = statusStore.setStatus(sessionId, nextSummary);
  const existing = currentStatuses[sessionId];
  if (
    !persistedChanged &&
    existing !== undefined &&
    existing.kind === nextSummary.kind &&
    existing.label === nextSummary.label &&
    existing.ownerPid === nextSummary.ownerPid
  ) {
    return undefined;
  }
  return { ...currentStatuses, [sessionId]: nextSummary };
}
