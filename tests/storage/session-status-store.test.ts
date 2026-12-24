import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  SESSION_STATUS_KINDS,
  createSessionStatusStore,
  isActiveStatusKind,
} from "../../src/storage/index.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oar-tui-status-store-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("SessionStatusStore", () => {
  test("persists active statuses when ownerPid is alive and downgrades dead owners fail-closed", () => {
    const stateDir = makeTempDir();
    const alivePids = new Set<number>([1001]);
    const store = createSessionStatusStore({
      stateDir,
      isPidAlive: (pid) => alivePids.has(pid),
    });

    const ts = "2026-12-24T12:00:00.000Z";
    expect(store.setStatus("s-live", { kind: "thinking", label: "Thinking", updatedAt: ts, ownerPid: 1001 })).toBe(true);
    expect(store.setStatus("s-dead", { kind: "tool_calling", label: "Tool", updatedAt: ts, ownerPid: 2002 })).toBe(true);
    expect(store.setStatus("s-no-pid", { kind: "waiting_input", label: "Waiting", updatedAt: ts })).toBe(true);
    expect(store.setStatus("s-failed", { kind: "failed", label: "Failed", updatedAt: ts })).toBe(true);

    const statuses = store.listStatuses();
    expect(statuses["s-live"]).toEqual({ kind: "thinking", label: "Thinking", updatedAt: ts, ownerPid: 1001 });
    expect(statuses["s-dead"]).toEqual({ kind: "idle", label: "Idle", updatedAt: ts });
    expect(statuses["s-no-pid"]).toEqual({ kind: "idle", label: "Idle", updatedAt: ts });
    expect(statuses["s-failed"]).toEqual({ kind: "failed", label: "Failed", updatedAt: ts });

    alivePids.delete(1001);
    expect(store.getStatus("s-live")).toEqual({ kind: "idle", label: "Idle", updatedAt: ts });
  });

  test("deduplicates unchanged status writes and supports clearOwnedActiveStatuses", () => {
    const stateDir = makeTempDir();
    const store = createSessionStatusStore({ stateDir, isPidAlive: () => true });

    const ts = "2026-12-24T12:00:00.000Z";
    expect(store.setStatus("s-1", { kind: "responding", label: "Responding", updatedAt: ts, ownerPid: 42 })).toBe(true);
    expect(store.setStatus("s-1", { kind: "responding", label: "Responding", updatedAt: "2026-12-24T12:00:05.000Z", ownerPid: 42 })).toBe(false);

    store.setStatus("s-2", { kind: "thinking", label: "Thinking", updatedAt: ts, ownerPid: 99 });
    store.setStatus("s-3", { kind: "failed", label: "Failed", updatedAt: ts, ownerPid: 42 });

    store.clearOwnedActiveStatuses(42, "2026-12-24T12:01:00.000Z");

    expect(store.getStatus("s-1")).toEqual({ kind: "idle", label: "Idle", updatedAt: "2026-12-24T12:01:00.000Z" });
    expect(store.getStatus("s-2")?.kind).toBe("thinking");
    expect(store.getStatus("s-3")?.kind).toBe("failed");

    store.deleteStatus("s-1");
    expect(store.getStatus("s-1")).toBeUndefined();
  });

  test("handles missing or corrupt per-session files safely without affecting valid sessions", () => {
    const stateDir = makeTempDir();
    const store = createSessionStatusStore({ stateDir });
    expect(store.listStatuses()).toEqual({});

    mkdirSync(store.dirPath, { recursive: true });
    writeFileSync(path.join(store.dirPath, "corrupt.json"), "{not-valid-json", "utf8");
    store.setStatus("s-ok", { kind: "failed", label: "Failed", updatedAt: "2026-12-24T12:00:00.000Z" });

    expect(store.listStatuses()).toEqual({
      "s-ok": { kind: "failed", label: "Failed", updatedAt: "2026-12-24T12:00:00.000Z" },
    });

    for (const kind of SESSION_STATUS_KINDS) {
      expect(isActiveStatusKind(kind)).toBe(kind !== "idle" && kind !== "failed");
    }
  });

  test("preserves all records across concurrent multi-process writes to distinct sessions", async () => {
    const stateDir = makeTempDir();
    const workerScript = `
      const fs = require("node:fs");
      const path = require("node:path");
      const crypto = require("node:crypto");
      const [dir, prefix, countStr] = process.argv.slice(1);
      fs.mkdirSync(dir, { recursive: true });
      const count = Number(countStr);
      for (let i = 0; i < count; i += 1) {
        const id = prefix + "-" + i;
        const filePath = path.join(dir, Buffer.from(id, "utf8").toString("base64url") + ".json");
        const tmp = filePath + "." + process.pid + "-" + crypto.randomBytes(4).toString("hex") + ".tmp";
        fs.writeFileSync(tmp, JSON.stringify({ sessionId: id, kind: "failed", label: "Failed", updatedAt: "2026-12-24T12:00:00.000Z" }));
        fs.renameSync(tmp, filePath);
      }
    `;
    const store = createSessionStatusStore({ stateDir });
    const runWorker = async (prefix: string): Promise<number | null> => {
      const child = spawn(process.execPath, ["-e", workerScript, store.dirPath, prefix, "50"], {
        stdio: "ignore",
      });
      const result: readonly unknown[] = await once(child, "exit");
      return typeof result[0] === "number" ? result[0] : null;
    };

    const codes = await Promise.all([runWorker("proc-a"), runWorker("proc-b")]);
    expect(codes).toEqual([0, 0]);
    expect(Object.keys(store.listStatuses())).toHaveLength(100);
  });

  test("notifies watchers when a session status file changes", async () => {
    const stateDir = makeTempDir();
    const store = createSessionStatusStore({ stateDir, isPidAlive: () => true });
    let hits = 0;
    const stop = store.watch(() => { hits += 1; });
    try {
      store.setStatus("s-watch", {
        kind: "thinking",
        label: "Thinking",
        updatedAt: "2026-12-24T12:00:00.000Z",
        ownerPid: 1001,
      });
      await vi.waitFor(() => { expect(hits).toBeGreaterThan(0); });
    } finally {
      stop();
    }
  });
});
