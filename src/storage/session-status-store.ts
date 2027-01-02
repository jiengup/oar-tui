import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, watch as fsWatch } from "node:fs";
import path from "node:path";
import { atomicWriteJson, resolveStateDir } from "./session-store.js";

export const SESSION_STATUS_KINDS = [
  "idle",
  "thinking",
  "tool_calling",
  "responding",
  "waiting_input",
  "compacting",
  "stopping",
  "failed",
] as const;

export type SessionStatusKind = (typeof SESSION_STATUS_KINDS)[number];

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
  readonly dirPath: string;
  readonly listStatuses: () => SessionStatusMap;
  readonly getStatus: (sessionId: string) => SessionStatusSummary | undefined;
  readonly setStatus: (sessionId: string, summary: SessionStatusSummary) => boolean;
  readonly deleteStatus: (sessionId: string) => void;
  readonly clearOwnedActiveStatuses: (ownerPid: number, updatedAt?: string) => void;
  readonly watch: (onChange: () => void) => () => void;
}

const VALID_KINDS = new Set<string>(SESSION_STATUS_KINDS);

function isSessionStatusKind(value: unknown): value is SessionStatusKind {
  return typeof value === "string" && VALID_KINDS.has(value);
}

export function isActiveStatusKind(kind: SessionStatusKind): boolean {
  return kind !== "idle" && kind !== "failed";
}

export function isSameSessionStatus(
  a: SessionStatusSummary | undefined,
  b: SessionStatusSummary | undefined,
): boolean {
  if (a === undefined || b === undefined) {
    return a === b;
  }
  return a.kind === b.kind && a.label === b.label && a.ownerPid === b.ownerPid;
}

export function isSameSessionStatusMap(a: SessionStatusMap, b: SessionStatusMap): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  for (const key of keysA) {
    if (!isSameSessionStatus(a[key], b[key])) {
      return false;
    }
  }
  return true;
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

interface StoredStatusFile {
  readonly sessionId: string;
  readonly summary: SessionStatusSummary;
}

function encodeSessionFileName(sessionId: string): string {
  return `${Buffer.from(sessionId, "utf8").toString("base64url")}.json`;
}

function decodeSessionFileName(fileName: string): string | undefined {
  if (!fileName.endsWith(".json")) {
    return undefined;
  }
  const stem = fileName.slice(0, -".json".length);
  if (stem.length === 0) {
    return undefined;
  }
  try {
    const decoded = Buffer.from(stem, "base64url").toString("utf8");
    return decoded.length > 0 ? decoded : undefined;
  } catch {
    return undefined;
  }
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

function readStatusFile(filePath: string, fallbackSessionId?: string): StoredStatusFile | undefined {
  if (!existsSync(filePath)) {
    return undefined;
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return undefined;
  }
  const summary = parseEntry(parsed);
  if (summary === undefined || !isPlainRecord(parsed)) {
    return undefined;
  }
  const sessionId =
    typeof parsed.sessionId === "string" && parsed.sessionId.length > 0
      ? parsed.sessionId
      : fallbackSessionId;
  if (sessionId === undefined || sessionId.length === 0) {
    return undefined;
  }
  return { sessionId, summary };
}

function writeStatusFile(filePath: string, sessionId: string, summary: SessionStatusSummary): void {
  atomicWriteJson(filePath, {
    sessionId,
    kind: summary.kind,
    label: summary.label,
    updatedAt: summary.updatedAt,
    ...(summary.ownerPid === undefined ? {} : { ownerPid: summary.ownerPid }),
  });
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

function readRawDirectory(dirPath: string): readonly StoredStatusFile[] {
  if (!existsSync(dirPath)) {
    return [];
  }
  let names: string[] = [];
  try {
    names = readdirSync(dirPath);
  } catch {
    return [];
  }
  const entries: StoredStatusFile[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) {
      continue;
    }
    const parsed = readStatusFile(path.join(dirPath, name), decodeSessionFileName(name));
    if (parsed !== undefined) {
      entries.push(parsed);
    }
  }
  return entries;
}

export function createSessionStatusStore(options: SessionStatusStoreOptions = {}): SessionStatusStore {
  const stateDir = resolveStateDir(options.stateDir);
  const dirPath = path.join(stateDir, "session-states");
  const checkAlive = options.isPidAlive ?? isProcessAlive;
  const statusPath = (sessionId: string): string => path.join(dirPath, encodeSessionFileName(sessionId));

  const listStatuses = (): SessionStatusMap => {
    const normalized: Record<string, SessionStatusSummary> = {};
    for (const entry of readRawDirectory(dirPath)) {
      normalized[entry.sessionId] = failClosedNormalize(entry.summary, checkAlive);
    }
    return normalized;
  };

  return {
    stateDir,
    dirPath,
    listStatuses,
    getStatus: (sessionId: string): SessionStatusSummary | undefined => {
      if (sessionId.length === 0) {
        return undefined;
      }
      const parsed = readStatusFile(statusPath(sessionId), sessionId);
      return parsed === undefined ? undefined : failClosedNormalize(parsed.summary, checkAlive);
    },
    setStatus: (sessionId: string, summary: SessionStatusSummary): boolean => {
      if (sessionId.length === 0) {
        return false;
      }
      const filePath = statusPath(sessionId);
      const existing = readStatusFile(filePath, sessionId);
      if (isSameSessionStatus(existing?.summary, summary)) {
        return false;
      }
      writeStatusFile(filePath, sessionId, summary);
      return true;
    },
    deleteStatus: (sessionId: string): void => {
      if (sessionId.length === 0) {
        return;
      }
      try {
        unlinkSync(statusPath(sessionId));
      } catch {
        // Ignore missing status files.
      }
    },
    clearOwnedActiveStatuses: (ownerPid: number, updatedAt = new Date().toISOString()): void => {
      for (const entry of readRawDirectory(dirPath)) {
        if (entry.summary.ownerPid === ownerPid && isActiveStatusKind(entry.summary.kind)) {
          writeStatusFile(statusPath(entry.sessionId), entry.sessionId, {
            kind: "idle",
            label: "Idle",
            updatedAt,
          });
        }
      }
    },
    watch: (onChange: () => void): (() => void) => {
      try {
        mkdirSync(dirPath, { recursive: true });
        const watcher = fsWatch(dirPath, { persistent: false }, (_eventType, fileName) => {
          if (fileName === null || fileName.endsWith(".json")) {
            onChange();
          }
        });
        return (): void => {
          watcher.close();
        };
      } catch {
        return (): void => {
          // Watching is best-effort; periodic liveness checks still refresh state.
        };
      }
    },
  };
}
