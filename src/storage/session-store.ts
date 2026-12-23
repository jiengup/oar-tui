import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export interface StoredSessionRecord {
  readonly id: string;
  readonly runtimeId: string;
  readonly nativeSessionId: string;
  readonly cwd: string;
  readonly title: string;
  readonly model?: string;
  readonly effort?: string;
  readonly serviceTier?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly voyageFiles: readonly string[];
}

export type ApprovalPolicy = "host" | "auto";

export interface UserPreferences {
  readonly defaultRuntimeId?: string;
  readonly defaultModel?: string;
  readonly defaultEffort?: string;
  readonly approvalPolicy: ApprovalPolicy;
  readonly lastSessionId?: string;
}

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  approvalPolicy: "host",
};

function resolveOptionalPref(nextVal: string | undefined, prevVal: string | undefined): string | undefined {
  if (nextVal !== undefined) {
    return nextVal.length > 0 ? nextVal : undefined;
  }
  return prevVal;
}

export function mergeUserPreferences(
  current: UserPreferences,
  patch: Partial<UserPreferences>,
): UserPreferences {
  const defaultRuntimeId = resolveOptionalPref(patch.defaultRuntimeId, current.defaultRuntimeId);
  const defaultModel = resolveOptionalPref(patch.defaultModel, current.defaultModel);
  const defaultEffort = resolveOptionalPref(patch.defaultEffort, current.defaultEffort);
  const lastSessionId = resolveOptionalPref(patch.lastSessionId, current.lastSessionId);
  return {
    approvalPolicy: patch.approvalPolicy ?? current.approvalPolicy,
    ...(defaultRuntimeId === undefined ? {} : { defaultRuntimeId }),
    ...(defaultModel === undefined ? {} : { defaultModel }),
    ...(defaultEffort === undefined ? {} : { defaultEffort }),
    ...(lastSessionId === undefined ? {} : { lastSessionId }),
  };
}

export interface SessionIndexStore {
  readonly stateDir: string;
  readonly listSessions: () => readonly StoredSessionRecord[];
  readonly getSession: (id: string) => StoredSessionRecord | undefined;
  readonly upsertSession: (record: StoredSessionRecord) => void;
  readonly deleteSession: (id: string) => void;
  readonly readPreferences: () => UserPreferences;
  readonly writePreferences: (preferences: UserPreferences) => void;
}

export function resolveStateDir(overrideDir?: string): string {
  if (overrideDir !== undefined && overrideDir.length > 0) {
    return path.resolve(overrideDir);
  }
  const envDir = process.env.OAR_TUI_STATE_DIR;
  if (envDir !== undefined && envDir.length > 0) {
    return path.resolve(envDir);
  }
  const xdgStateHome = process.env.XDG_STATE_HOME;
  if (xdgStateHome !== undefined && xdgStateHome.length > 0) {
    return path.join(path.resolve(xdgStateHome), "oar-tui");
  }
  return path.join(os.homedir(), ".local", "state", "oar-tui");
}

export function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const suffix = `${String(process.pid)}-${randomBytes(4).toString("hex")}`;
  const tmpPath = `${filePath}.${suffix}.tmp`;
  const payload = `${JSON.stringify(data, null, 2)}\n`;
  try {
    writeFileSync(tmpPath, payload, "utf8");
    renameSync(tmpPath, filePath);
  } catch (error) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // Best-effort cleanup of temp file.
    }
    throw error;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function parseStoredSession(raw: unknown): StoredSessionRecord | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const id = readOptionalString(raw, "id");
  const runtimeId = readOptionalString(raw, "runtimeId");
  const nativeSessionId = readOptionalString(raw, "nativeSessionId");
  const cwd = readOptionalString(raw, "cwd");
  const title = typeof raw.title === "string" ? raw.title : undefined;
  const createdAt = readOptionalString(raw, "createdAt");
  const updatedAt = readOptionalString(raw, "updatedAt");
  const rawFiles = raw.voyageFiles;

  if (
    id === undefined ||
    runtimeId === undefined ||
    nativeSessionId === undefined ||
    cwd === undefined ||
    title === undefined ||
    createdAt === undefined ||
    updatedAt === undefined ||
    !Array.isArray(rawFiles)
  ) {
    return undefined;
  }

  const voyageFiles: string[] = [];
  for (const item of rawFiles) {
    if (typeof item === "string" && item.length > 0) {
      voyageFiles.push(item);
    }
  }

  const model = readOptionalString(raw, "model");
  const effort = readOptionalString(raw, "effort");
  const serviceTier = readOptionalString(raw, "serviceTier");

  return {
    id,
    runtimeId,
    nativeSessionId,
    cwd,
    title,
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    ...(serviceTier === undefined ? {} : { serviceTier }),
    createdAt,
    updatedAt,
    voyageFiles,
  };
}

function parsePreferences(raw: unknown): UserPreferences {
  if (!isPlainRecord(raw)) {
    return DEFAULT_USER_PREFERENCES;
  }
  const approvalPolicy: ApprovalPolicy = raw.approvalPolicy === "auto" ? "auto" : "host";
  const defaultRuntimeId = readOptionalString(raw, "defaultRuntimeId");
  const defaultModel = readOptionalString(raw, "defaultModel");
  const defaultEffort = readOptionalString(raw, "defaultEffort");
  const lastSessionId = readOptionalString(raw, "lastSessionId");
  return {
    approvalPolicy,
    ...(defaultRuntimeId === undefined ? {} : { defaultRuntimeId }),
    ...(defaultModel === undefined ? {} : { defaultModel }),
    ...(defaultEffort === undefined ? {} : { defaultEffort }),
    ...(lastSessionId === undefined ? {} : { lastSessionId }),
  };
}

function readJsonFileSafe(filePath: string): unknown {
  if (!existsSync(filePath)) {
    return undefined;
  }
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return undefined;
  }
}

export function createSessionIndexStore(stateDirOverride?: string): SessionIndexStore {
  const stateDir = resolveStateDir(stateDirOverride);
  const sessionsFile = path.join(stateDir, "sessions.json");
  const preferencesFile = path.join(stateDir, "preferences.json");

  const loadAll = (): StoredSessionRecord[] => {
    const parsed = readJsonFileSafe(sessionsFile);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const records: StoredSessionRecord[] = [];
    for (const item of parsed) {
      const valid = parseStoredSession(item);
      if (valid !== undefined) {
        records.push(valid);
      }
    }
    records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return records;
  };

  return {
    stateDir,
    listSessions: (): readonly StoredSessionRecord[] => loadAll(),
    getSession: (id: string): StoredSessionRecord | undefined =>
      loadAll().find((record) => record.id === id),
    upsertSession: (record: StoredSessionRecord): void => {
      const existing = loadAll().filter((item) => item.id !== record.id);
      const next = [record, ...existing];
      next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      atomicWriteJson(sessionsFile, next);
    },
    deleteSession: (id: string): void => {
      const next = loadAll().filter((item) => item.id !== id);
      atomicWriteJson(sessionsFile, next);
    },
    readPreferences: (): UserPreferences => parsePreferences(readJsonFileSafe(preferencesFile)),
    writePreferences: (preferences: UserPreferences): void => {
      atomicWriteJson(preferencesFile, preferences);
    },
  };
}
