import type { SessionView, TaskMap } from "@botiverse/oar/observe";
import type { ReplayedVoyage } from "./voyage-store.js";

const CACHE_TYPE_KEY = "$oarCacheType";

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function encodeCacheValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (value instanceof Map) {
    const entries: [unknown, unknown][] = [];
    for (const [k, v] of value.entries()) {
      entries.push([encodeCacheValue(k), encodeCacheValue(v)]);
    }
    return { [CACHE_TYPE_KEY]: "Map", entries };
  }
  if (value instanceof Set) {
    const values: unknown[] = [];
    for (const item of value.values()) {
      values.push(encodeCacheValue(item));
    }
    return { [CACHE_TYPE_KEY]: "Set", values };
  }
  if (Array.isArray(value)) {
    return value.map((item) => encodeCacheValue(item));
  }
  const encoded: Record<string, unknown> = {};
  for (const [key, propValue] of Object.entries(value)) {
    if (propValue !== undefined) {
      encoded[key] = encodeCacheValue(propValue);
    }
  }
  if (CACHE_TYPE_KEY in encoded) {
    return { [CACHE_TYPE_KEY]: "Record", value: encoded };
  }
  return encoded;
}

export function decodeCacheValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => decodeCacheValue(item));
  }
  if (!isPlainRecord(value)) {
    return value;
  }
  const tag = value[CACHE_TYPE_KEY];
  if (tag === "Map" && Array.isArray(value.entries)) {
    const map = new Map<unknown, unknown>();
    for (const entry of value.entries) {
      if (!Array.isArray(entry) || entry.length !== 2) {
        return undefined;
      }
      map.set(decodeCacheValue(entry[0]), decodeCacheValue(entry[1]));
    }
    return map;
  }
  if (tag === "Set" && Array.isArray(value.values)) {
    const set = new Set<unknown>();
    for (const item of value.values) {
      set.add(decodeCacheValue(item));
    }
    return set;
  }
  if (tag === "Record" && isPlainRecord(value.value)) {
    const decoded: Record<string, unknown> = {};
    for (const [key, propValue] of Object.entries(value.value)) {
      decoded[key] = decodeCacheValue(propValue);
    }
    return decoded;
  }
  const decoded: Record<string, unknown> = {};
  for (const [key, propValue] of Object.entries(value)) {
    decoded[key] = decodeCacheValue(propValue);
  }
  return decoded;
}

function isSessionViewLike(value: unknown): value is SessionView {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (
    !Array.isArray(value.messages) ||
    !Array.isArray(value.pendingInputs) ||
    !Array.isArray(value.pendingRequests) ||
    typeof value.openTurn !== "number" ||
    !isPlainRecord(value.status) ||
    !(value.usageBySession instanceof Map) ||
    !(value.usageByAgent instanceof Map) ||
    !isPlainRecord(value.conversation)
  ) {
    return false;
  }
  const conv = value.conversation;
  return (
    conv.inputs instanceof Map &&
    conv.requests instanceof Map &&
    conv.drops instanceof Map &&
    conv.actions instanceof Map &&
    conv.cursors instanceof Map &&
    Array.isArray(conv.updates)
  );
}

function isTaskMapLike(value: unknown): value is TaskMap {
  return value instanceof Map;
}

export function isReplayedVoyageLike(value: unknown): value is ReplayedVoyage {
  return isPlainRecord(value) && isSessionViewLike(value.view) && isTaskMapLike(value.tasks);
}
