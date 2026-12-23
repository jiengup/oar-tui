import { createHash } from "node:crypto";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  decodeCacheValue,
  encodeCacheValue,
  isPlainRecord,
  isReplayedVoyageLike,
} from "./cache-codec.js";
import { atomicWriteJson } from "./session-store.js";
import { VOYAGE_FORMAT, type ReplayedVoyage } from "./voyage-store.js";

export const SESSION_CACHE_VERSION = 1;
const DEFAULT_MAX_MEMORY_ENTRIES = 16;

export interface VoyageFileFingerprint {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
}

export type SessionCacheMissReason =
  | "not_found"
  | "missing_voyage_file"
  | "corrupt_json"
  | "invalid_envelope"
  | "version_mismatch"
  | "manifest_mismatch"
  | "invalid_payload";

export type SessionCacheLookup =
  | {
      readonly hit: true;
      readonly source: "memory" | "disk";
      readonly value: ReplayedVoyage;
    }
  | {
      readonly hit: false;
      readonly reason: SessionCacheMissReason;
    };

export interface SessionCacheOptions {
  readonly stateDir: string;
  readonly maxMemoryEntries?: number;
  readonly oarVersion?: string;
}

export interface SessionCacheStore {
  readonly oarVersion: string;
  readonly cacheFilePath: (sessionId: string) => string;
  readonly get: (sessionId: string, voyageFiles: readonly string[]) => SessionCacheLookup;
  readonly set: (sessionId: string, voyageFiles: readonly string[], value: ReplayedVoyage) => void;
  readonly invalidate: (sessionId: string) => void;
  readonly clearMemory: () => void;
}

interface MemoryCacheEntry {
  readonly manifest: readonly VoyageFileFingerprint[];
  readonly value: ReplayedVoyage;
}

let cachedOarVersion: string | null = null;

export function resolveOarVersion(): string {
  if (cachedOarVersion !== null) {
    return cachedOarVersion;
  }
  try {
    const observeEntry = fileURLToPath(import.meta.resolve("@botiverse/oar/observe"));
    let currentDir = path.dirname(observeEntry);
    for (let depth = 0; depth < 8; depth += 1) {
      const pkgPath = path.join(currentDir, "package.json");
      if (existsSync(pkgPath)) {
        const parsed: unknown = JSON.parse(readFileSync(pkgPath, "utf8"));
        if (
          isPlainRecord(parsed) &&
          parsed.name === "@botiverse/oar" &&
          typeof parsed.version === "string" &&
          parsed.version.length > 0
        ) {
          cachedOarVersion = parsed.version;
          return cachedOarVersion;
        }
      }
      const parent = path.dirname(currentDir);
      if (parent === currentDir) {
        break;
      }
      currentDir = parent;
    }
  } catch {
    // Fall through to unknown.
  }
  cachedOarVersion = "unknown";
  return cachedOarVersion;
}

export function computeVoyageManifest(
  voyageFiles: readonly string[],
): readonly VoyageFileFingerprint[] | null {
  const manifest: VoyageFileFingerprint[] = [];
  for (const filePath of voyageFiles) {
    if (filePath.length === 0 || !existsSync(filePath)) {
      return null;
    }
    try {
      const content = readFileSync(filePath);
      const sha256 = createHash("sha256").update(content).digest("hex");
      manifest.push({ path: filePath, size: content.byteLength, sha256 });
    } catch {
      return null;
    }
  }
  return manifest;
}

function manifestsEqual(
  expected: readonly VoyageFileFingerprint[],
  actual: readonly VoyageFileFingerprint[],
): boolean {
  if (expected.length !== actual.length) {
    return false;
  }
  for (let i = 0; i < expected.length; i += 1) {
    const left = expected[i];
    const right = actual[i];
    if (
      left === undefined ||
      right === undefined ||
      left.path !== right.path ||
      left.size !== right.size ||
      left.sha256 !== right.sha256
    ) {
      return false;
    }
  }
  return true;
}

function parseManifest(raw: unknown): readonly VoyageFileFingerprint[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const result: VoyageFileFingerprint[] = [];
  for (const item of raw) {
    if (
      !isPlainRecord(item) ||
      typeof item.path !== "string" ||
      item.path.length === 0 ||
      typeof item.size !== "number" ||
      !Number.isInteger(item.size) ||
      item.size < 0 ||
      typeof item.sha256 !== "string" ||
      item.sha256.length !== 64
    ) {
      return null;
    }
    result.push({ path: item.path, size: item.size, sha256: item.sha256 });
  }
  return result;
}

function safeCacheFileName(sessionId: string): string {
  return `${encodeURIComponent(sessionId)}.json`;
}

export function createSessionCache(options: SessionCacheOptions): SessionCacheStore {
  const cacheDir = path.join(options.stateDir, "cache", "sessions");
  const maxMemoryEntries = Math.max(1, options.maxMemoryEntries ?? DEFAULT_MAX_MEMORY_ENTRIES);
  const oarVersion = options.oarVersion ?? resolveOarVersion();
  const memory = new Map<string, MemoryCacheEntry>();

  const cacheFilePath = (sessionId: string): string =>
    path.join(cacheDir, safeCacheFileName(sessionId));

  const setMemory = (sessionId: string, entry: MemoryCacheEntry): void => {
    memory.delete(sessionId);
    memory.set(sessionId, entry);
    while (memory.size > maxMemoryEntries) {
      const oldestKey = memory.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      memory.delete(oldestKey);
    }
  };

  return {
    oarVersion,
    cacheFilePath,

    get: (sessionId: string, voyageFiles: readonly string[]): SessionCacheLookup => {
      const liveManifest = computeVoyageManifest(voyageFiles);
      if (liveManifest === null) {
        return { hit: false, reason: "missing_voyage_file" };
      }

      const memEntry = memory.get(sessionId);
      if (memEntry !== undefined && manifestsEqual(memEntry.manifest, liveManifest)) {
        setMemory(sessionId, memEntry);
        return { hit: true, source: "memory", value: memEntry.value };
      }

      const filePath = cacheFilePath(sessionId);
      if (!existsSync(filePath)) {
        return { hit: false, reason: "not_found" };
      }

      let rawEnvelope: unknown = null;
      try {
        rawEnvelope = JSON.parse(readFileSync(filePath, "utf8"));
      } catch {
        return { hit: false, reason: "corrupt_json" };
      }

      if (!isPlainRecord(rawEnvelope)) {
        return { hit: false, reason: "invalid_envelope" };
      }

      if (
        rawEnvelope.cacheVersion !== SESSION_CACHE_VERSION ||
        rawEnvelope.voyageFormat !== VOYAGE_FORMAT ||
        rawEnvelope.oarVersion !== oarVersion ||
        rawEnvelope.sessionId !== sessionId
      ) {
        return { hit: false, reason: "version_mismatch" };
      }

      const diskManifest = parseManifest(rawEnvelope.manifest);
      if (diskManifest === null || !manifestsEqual(diskManifest, liveManifest)) {
        return { hit: false, reason: "manifest_mismatch" };
      }

      const decoded = decodeCacheValue(rawEnvelope.data);
      if (!isReplayedVoyageLike(decoded)) {
        return { hit: false, reason: "invalid_payload" };
      }

      setMemory(sessionId, { manifest: liveManifest, value: decoded });
      return { hit: true, source: "disk", value: decoded };
    },

    set: (sessionId: string, voyageFiles: readonly string[], value: ReplayedVoyage): void => {
      const manifest = computeVoyageManifest(voyageFiles);
      if (manifest === null) {
        return;
      }

      setMemory(sessionId, { manifest, value });

      const envelope = {
        cacheVersion: SESSION_CACHE_VERSION,
        voyageFormat: VOYAGE_FORMAT,
        oarVersion,
        sessionId,
        savedAt: new Date().toISOString(),
        manifest,
        data: encodeCacheValue(value),
      };

      try {
        atomicWriteJson(cacheFilePath(sessionId), envelope);
      } catch {
        // Cache persistence is best-effort; voyage JSONL remains source of truth.
      }
    },

    invalidate: (sessionId: string): void => {
      memory.delete(sessionId);
      const filePath = cacheFilePath(sessionId);
      try {
        if (existsSync(filePath)) {
          unlinkSync(filePath);
        }
      } catch {
        // Best-effort cache cleanup.
      }
    },

    clearMemory: (): void => {
      memory.clear();
    },
  };
}
