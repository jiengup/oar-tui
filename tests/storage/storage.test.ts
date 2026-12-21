import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AvailableInstallation } from "@botiverse/oar/capabilities";
import { awaitIdle } from "@botiverse/oar/observe";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { afterEach, describe, expect, test } from "vitest";
import {
  DEFAULT_USER_PREFERENCES,
  VOYAGE_FORMAT,
  createSessionIndexStore,
  openVoyageRecorder,
  replayVoyages,
  voyageFilePath,
  type StoredSessionRecord,
} from "../../src/storage/index.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oar-tui-storage-"));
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

describe("SessionIndexStore", () => {
  test("atomically persists and orders sessions by updatedAt descending", () => {
    const dir = makeTempDir();
    const store = createSessionIndexStore(dir);

    expect(store.listSessions()).toEqual([]);
    expect(store.readPreferences()).toEqual(DEFAULT_USER_PREFERENCES);

    const first: StoredSessionRecord = {
      id: "sess-1",
      runtimeId: "rt-a",
      nativeSessionId: "native-1",
      cwd: "/tmp/a",
      title: "First",
      createdAt: "2026-12-20T10:00:00.000Z",
      updatedAt: "2026-12-20T10:00:00.000Z",
      voyageFiles: [],
    };
    const second: StoredSessionRecord = {
      id: "sess-2",
      runtimeId: "rt-b",
      nativeSessionId: "native-2",
      cwd: "/tmp/b",
      title: "Second",
      model: "demo-model",
      effort: "high",
      createdAt: "2026-12-20T10:05:00.000Z",
      updatedAt: "2026-12-20T10:05:00.000Z",
      voyageFiles: ["/tmp/0.voyage.jsonl"],
    };

    store.upsertSession(first);
    store.upsertSession(second);

    const listed = store.listSessions();
    expect(listed.map((item) => item.id)).toEqual(["sess-2", "sess-1"]);
    expect(store.getSession("sess-2")?.effort).toBe("high");

    store.writePreferences({
      approvalPolicy: "auto",
      defaultRuntimeId: "rt-b",
      lastSessionId: "sess-2",
    });
    expect(store.readPreferences()).toEqual({
      approvalPolicy: "auto",
      defaultRuntimeId: "rt-b",
      lastSessionId: "sess-2",
    });

    store.deleteSession("sess-2");
    expect(store.listSessions().map((item) => item.id)).toEqual(["sess-1"]);
  });

  test("recovers gracefully from corrupt JSON files", () => {
    const dir = makeTempDir();
    writeFileSync(path.join(dir, "sessions.json"), "{corrupt", "utf8");
    writeFileSync(path.join(dir, "preferences.json"), "not-json", "utf8");

    const store = createSessionIndexStore(dir);
    expect(store.listSessions()).toEqual([]);
    expect(store.readPreferences()).toEqual(DEFAULT_USER_PREFERENCES);
  });
});

describe("VoyageStore", () => {
  test("records real oar-voyage/3 JSONL and replays multiple open cycles with distinct streamIds", async () => {
    const dir = makeTempDir();
    const file0 = voyageFilePath(dir, "s1", 0);
    const file1 = voyageFilePath(dir, "s1", 1);

    const rt = scriptedRuntime({
      id: "scripted-voyage",
      turn: (turn) => {
        turn.say(`Echo: ${turn.input}`);
      },
    });
    const inst: AvailableInstallation = { kind: "available", via: "bundled" };

    // Open cycle 0
    const s0 = await rt.session(inst, { cwd: dir });
    const rec0 = openVoyageRecorder(file0, {
      runtime: rt.id,
      cwd: dir,
      sessionId: s0.id,
      startedAt: Date.now(),
      recorder: "oar-tui-test",
    });
    const unsub0 = s0.rawEvents((record) => {
      rec0.record(record);
    }, { sessionId: s0.id, afterSeq: -1 });
    await s0.deliver("Hello turn 1");
    await awaitIdle(s0);
    unsub0();
    rec0.end("closed");
    await s0.dispose();

    // Open cycle 1 (seq restarts at 0)
    const s1 = await rt.session(inst, { cwd: dir });
    const rec1 = openVoyageRecorder(file1, {
      runtime: rt.id,
      cwd: dir,
      sessionId: s1.id,
      startedAt: Date.now(),
      recorder: "oar-tui-test",
    });
    const unsub1 = s1.rawEvents((record) => {
      rec1.record(record);
    }, { sessionId: s1.id, afterSeq: -1 });
    await s1.deliver("Hello turn 2");
    await awaitIdle(s1);
    unsub1();
    rec1.end("closed");
    await s1.dispose();

    const raw0 = readFileSync(file0, "utf8");
    expect(raw0).toContain(`"format":"${VOYAGE_FORMAT}"`);

    // Append a corrupted partial line to verify crash resilience.
    writeFileSync(file1, `${readFileSync(file1, "utf8")}{"kind":"record","truncated":`, "utf8");

    const replayed = replayVoyages([file0, file1]);
    const turns = replayed.view.messages.filter((msg) => msg.kind === "turn");
    const inputs = replayed.view.messages.filter((msg) => msg.kind === "input");
    expect(turns.length).toBe(2);
    expect(inputs.map((msg) => msg.input.input)).toEqual(["Hello turn 1", "Hello turn 2"]);
  });
});
