import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { atomicWriteJson, resolveStateDir } from "./session-store.js";

export type SessionStatusKind =
  | "idle"
  | "thinking"
  | "tool_calling"
  | "responding"
  | "waiting_input"
  | "compacting"
  | "stopping"
  | "failed";

export interface SessionStatusSummary {
  readonly kind: SessionStatusKind;
  readonly label: string;
  readonly updatedAt: string;
  /** PID of the process currently owning an active state; verified on read to prevent ghost statuses. */
  readonly ownerPid?: number;
}

export type SessionStatusMap = Readonly<Record<string, SessionStatusSummary>>;

export interface SessionStatusStoreOptions {
  readonly stateDir?: string;
  /** Injectable PID liveness predicate for deterministic testing. */
  readonly isPidAlive?: (pid: number) => boolean;
}

export interface SessionStatusStore {
  readonly stateDir: string;
  readonly filePath: string;
  readonly listStatuses: () => SessionStatusMap;
  readonly getStatus: (sessionId: string) => SessionStatusSummary | undefined;
  readonly setStatus: (sessionId: string, summary: SessionStatusSummary) => boolean;
  readonly deleteStatus: (sessionId: string) => void;
  readonly clearOwnedActiveStatuses: (ownerPid: number, updatedAt?: string) => void;
}

const VALID_KINDS = new Set<string>([
  "idle",
  "thinking",
  "tool_calling",
  "responding",
  "waiting_input",
  "compacting",
  "stopping",
  "failed",
]);

function isSessionStatusKind(value: unknown): value is SessionStatusKind {
  return typeof value === "string" && VALID_KINDS.has(value);
}

export function isActiveStatusKind(kind: SessionStatusKind): boolean {
  return kind !== "idle" && kind !== "failed";
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "EPERM") {
      return true;
    }
    return false;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseOwnerPid(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

function parseEntry(raw: unknown): SessionStatusSummary | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  if (!isSessionStatusKind(raw.kind)) {
    return undefined;
  }
  const label = typeof raw.label === "string" && raw.label.length > 0 ? raw.label : undefined;
  const updatedAt = typeof raw.updatedAt === "string" && raw.updatedAt.length > 0 ? raw.updatedAt : undefined;
  if (label === undefined || updatedAt === undefined) {
    return undefined;
  }
  const ownerPid = parseOwnerPid(raw.ownerPid);
  return {
    kind: raw.kind,
    label,
    updatedAt,
    ...(ownerPid === undefined ? {} : { ownerPid }),
  };
}

function failClosedNormalize(
  entry: SessionStatusSummary,
  isPidAlive: (pid: number) => boolean,
): SessionStatusSummary {
  if (!isActiveStatusKind(entry.kind)) {
    return entry;
  }
  if (entry.ownerPid !== undefined && isPidAlive(entry.ownerPid)) {
    return entry;
  }
  return {
    kind: "idle",
    label: "Idle",
    updatedAt: entry.updatedAt,
  };
}

function readRawMap(filePath: string): Record<string, SessionStatusSummary> {
  if (!existsSync(filePath)) {
    return {};
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return {};
  }
  if (!isPlainRecord(parsed)) {
    return {};
  }
  const map: Record<string, SessionStatusSummary> = {};
  for (const [sessionId, value] of Object.entries(parsed)) {
    if (sessionId.length === 0) {
      continue;
    }
    const entry = parseEntry(value);
    if (entry !== undefined) {
      map[sessionId] = entry;
    }
  }
  return map;
}

function isSameStatus(a: SessionStatusSummary | undefined, b: SessionStatusSummary): boolean {
  if (a === undefined) {
    return false;
  }
  return a.kind === b.kind && a.label === b.label && a.ownerPid === b.ownerPid;
}

export function createSessionStatusStore(options: SessionStatusStoreOptions = {}): SessionStatusStore {
  const stateDir = resolveStateDir(options.stateDir);
  const filePath = path.join(stateDir, "session-states.json");
  const checkAlive = options.isPidAlive ?? isProcessAlive;

  const listStatuses = (): SessionStatusMap => {
    const raw = readRawMap(filePath);
    const normalized: Record<string, SessionStatusSummary> = {};
    for (const [sessionId, entry] of Object.entries(raw)) {
      normalized[sessionId] = failClosedNormalize(entry, checkAlive);
    }
    return normalized;
  };

  return {
    stateDir,
    filePath,
    listStatuses,
    getStatus: (sessionId: string): SessionStatusSummary | undefined => listStatuses()[sessionId],
    setStatus: (sessionId: string, summary: SessionStatusSummary): boolean => {
      if (sessionId.length === 0) {
        return false;
      }
      const current = readRawMap(filePath);
      if (isSameStatus(current[sessionId], summary)) {
        return false;
      }
      current[sessionId] = summary;
      atomicWriteJson(filePath, current);
      return true;
    },
    deleteStatus: (sessionId: string): void => {
      const current = readRawMap(filePath);
      if (!(sessionId in current)) {
        return;
      }
      delete current[sessionId];
      atomicWriteJson(filePath, current);
    },
    clearOwnedActiveStatuses: (ownerPid: number, updatedAt = new Date().toISOString()): void => {
      const current = readRawMap(filePath);
      let changed = false;
      for (const [sessionId, entry] of Object.entries(current)) {
        if (entry.ownerPid === ownerPid && isActiveStatusKind(entry.kind)) {
          current[sessionId] = {
            kind: "idle",
            label: "Idle",
            updatedAt,
          };
          changed = true;
        }
      }
      if (changed) {
        atomicWriteJson(filePath, current);
      }
    },
  };
}
