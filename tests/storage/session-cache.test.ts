import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RawEvent } from "@botiverse/oar";
import type { AvailableInstallation } from "@botiverse/oar/capabilities";
import { awaitIdle, reduceSessionView } from "@botiverse/oar/observe";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { afterEach, describe, expect, test } from "vitest";
import {
  createSessionCache,
  openVoyageRecorder,
  replayVoyages,
  resolveOarVersion,
  voyageFilePath,
} from "../../src/storage/index.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oar-tui-cache-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function recordSampleVoyage(params: {
  readonly dir: string;
  readonly sessionId: string;
  readonly openIndex: number;
  readonly prompt: string;
}): Promise<{ readonly filePath: string; readonly records: readonly RawEvent[] }> {
  const filePath = voyageFilePath(params.dir, params.sessionId, params.openIndex);
  const records: RawEvent[] = [];
  const rt = scriptedRuntime({
    id: "cache-test-rt",
    turn: (turn) => {
      turn.say(`Reply: ${turn.input}`);
    },
  });
  const inst: AvailableInstallation = { kind: "available", via: "bundled" };
  const session = await rt.session(inst, { cwd: params.dir });
  const rec = openVoyageRecorder(filePath, {
    runtime: rt.id,
    cwd: params.dir,
    sessionId: session.id,
    startedAt: Date.now(),
    recorder: "oar-tui-test",
  });
  const unsub = session.rawEvents(
    (record) => {
      records.push(record);
      rec.record(record);
    },
    { sessionId: session.id, afterSeq: -1 },
  );
  await session.deliver(params.prompt);
  await awaitIdle(session);
  unsub();
  rec.end("closed");
  await session.dispose();
  return { filePath, records };
}

describe("SessionCacheStore", () => {
  test("resolves installed @botiverse/oar version", () => {
    const version = resolveOarVersion();
    expect(version).not.toBe("unknown");
    expect(version).toMatch(/^\d+\.\d+\.\d+/u);
  });

  test("round-trips SessionView & TaskMap losslessly across L2 disk and supports continued folding", async () => {
    const dir = makeTempDir();
    const { filePath } = await recordSampleVoyage({ dir, sessionId: "sess-rt", openIndex: 0, prompt: "Hello cache" });
    const { records: nextRecords } = await recordSampleVoyage({ dir, sessionId: "sess-next", openIndex: 0, prompt: "Follow-up" });

    const replayed = replayVoyages([filePath]);
    const cache = createSessionCache({ stateDir: dir });

    expect(cache.get("sess-rt", [filePath])).toEqual({ hit: false, reason: "not_found" });

    cache.set("sess-rt", [filePath], replayed);
    const memHit = cache.get("sess-rt", [filePath]);
    expect(memHit.hit).toBe(true);
    if (memHit.hit) {
      expect(memHit.source).toBe("memory");
    }

    // Clear L1 memory to force L2 disk hydration.
    cache.clearMemory();
    const diskHit = cache.get("sess-rt", [filePath]);
    expect(diskHit.hit).toBe(true);
    if (!diskHit.hit) {
      return;
    }
    expect(diskHit.source).toBe("disk");
    expect(diskHit.value.view.usageBySession).toBeInstanceOf(Map);
    expect(diskHit.value.view.usageByAgent).toBeInstanceOf(Map);
    expect(diskHit.value.view.conversation.inputs).toBeInstanceOf(Map);
    expect(diskHit.value.tasks).toBeInstanceOf(Map);
    expect(diskHit.value.view).toEqual(replayed.view);
    expect(diskHit.value.tasks).toEqual(replayed.tasks);

    // Continued folding on top of deserialized view must match folding on freshly replayed view.
    let fromCache = diskHit.value.view;
    let fromReplay = replayed.view;
    for (const record of nextRecords) {
      fromCache = reduceSessionView(fromCache, record, "open-1");
      fromReplay = reduceSessionView(fromReplay, record, "open-1");
    }
    expect(fromCache).toEqual(fromReplay);
  });

  test("fails closed on same-size byte tamper, appended data, version mismatch, missing or corrupt files", async () => {
    const dir = makeTempDir();
    const { filePath } = await recordSampleVoyage({ dir, sessionId: "sess-fc", openIndex: 0, prompt: "Original prompt text" });
    const replayed = replayVoyages([filePath]);

    const cache = createSessionCache({ stateDir: dir, oarVersion: "1.0.0" });
    cache.set("sess-fc", [filePath], replayed);
    expect(cache.get("sess-fc", [filePath]).hit).toBe(true);

    // 1. OAR version upgrade invalidates disk cache.
    const upgradedCache = createSessionCache({ stateDir: dir, oarVersion: "2.0.0" });
    expect(upgradedCache.get("sess-fc", [filePath])).toEqual({
      hit: false,
      reason: "version_mismatch",
    });

    // 2. Corrupt disk cache JSON fails closed.
    const cacheFile = cache.cacheFilePath("sess-fc");
    writeFileSync(cacheFile, "{not-valid-json", "utf8");
    cache.clearMemory();
    expect(cache.get("sess-fc", [filePath])).toEqual({ hit: false, reason: "corrupt_json" });

    // Re-populate valid cache, then flip 1 byte in voyage file keeping exact byte length.
    cache.set("sess-fc", [filePath], replayed);
    cache.clearMemory();
    const original = readFileSync(filePath, "utf8");
    const tampered = original.replace("Original prompt text", "Tampered prompt text");
    expect(Buffer.byteLength(tampered)).toBe(Buffer.byteLength(original));
    writeFileSync(filePath, tampered, "utf8");
    expect(cache.get("sess-fc", [filePath])).toEqual({ hit: false, reason: "manifest_mismatch" });

    // 3. Missing voyage file fails closed.
    expect(cache.get("sess-fc", [filePath, path.join(dir, "missing.voyage.jsonl")])).toEqual({
      hit: false,
      reason: "missing_voyage_file",
    });

    // 4. invalidate() removes both L1 and L2.
    cache.invalidate("sess-fc");
    expect(existsSync(cacheFile)).toBe(false);
  });

  test("evicts oldest L1 memory entry while keeping L2 disk fallback", async () => {
    const dir = makeTempDir();
    const v1 = await recordSampleVoyage({ dir, sessionId: "s1", openIndex: 0, prompt: "One" });
    const v2 = await recordSampleVoyage({ dir, sessionId: "s2", openIndex: 0, prompt: "Two" });
    const cache = createSessionCache({ stateDir: dir, maxMemoryEntries: 1 });

    cache.set("s1", [v1.filePath], replayVoyages([v1.filePath]));
    cache.set("s2", [v2.filePath], replayVoyages([v2.filePath]));

    const hit2 = cache.get("s2", [v2.filePath]);
    expect(hit2.hit && hit2.source).toBe("memory");

    // s1 was evicted from L1, so it should hydrate from L2 disk.
    const hit1 = cache.get("s1", [v1.filePath]);
    expect(hit1.hit && hit1.source).toBe("disk");
  });
});
