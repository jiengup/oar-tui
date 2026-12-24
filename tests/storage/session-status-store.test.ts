import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createSessionStatusStore, isActiveStatusKind } from "../../src/storage/index.js";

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
    expect(
      store.setStatus("s-live", {
        kind: "thinking",
        label: "Thinking",
        updatedAt: ts,
        ownerPid: 1001,
      }),
    ).toBe(true);
    expect(
      store.setStatus("s-dead", {
        kind: "tool_calling",
        label: "Tool",
        updatedAt: ts,
        ownerPid: 2002,
      }),
    ).toBe(true);
    expect(
      store.setStatus("s-no-pid", {
        kind: "waiting_input",
        label: "Waiting",
        updatedAt: ts,
      }),
    ).toBe(true);
    expect(
      store.setStatus("s-failed", {
        kind: "failed",
        label: "Failed",
        updatedAt: ts,
      }),
    ).toBe(true);

    const statuses = store.listStatuses();
    expect(statuses["s-live"]).toEqual({
      kind: "thinking",
      label: "Thinking",
      updatedAt: ts,
      ownerPid: 1001,
    });
    expect(statuses["s-dead"]).toEqual({
      kind: "idle",
      label: "Idle",
      updatedAt: ts,
    });
    expect(statuses["s-no-pid"]).toEqual({
      kind: "idle",
      label: "Idle",
      updatedAt: ts,
    });
    expect(statuses["s-failed"]).toEqual({
      kind: "failed",
      label: "Failed",
      updatedAt: ts,
    });

    // Once PID 1001 exits, fail-closed normalization automatically downgrades s-live to idle.
    alivePids.delete(1001);
    expect(store.getStatus("s-live")).toEqual({
      kind: "idle",
      label: "Idle",
      updatedAt: ts,
    });
  });

  test("deduplicates unchanged status writes and supports clearOwnedActiveStatuses", () => {
    const stateDir = makeTempDir();
    const store = createSessionStatusStore({
      stateDir,
      isPidAlive: () => true,
    });

    const ts = "2026-12-24T12:00:00.000Z";
    expect(
      store.setStatus("s-1", {
        kind: "responding",
        label: "Responding",
        updatedAt: ts,
        ownerPid: 42,
      }),
    ).toBe(true);
    // Same kind, label, ownerPid -> no-op write.
    expect(
      store.setStatus("s-1", {
        kind: "responding",
        label: "Responding",
        updatedAt: "2026-12-24T12:00:05.000Z",
        ownerPid: 42,
      }),
    ).toBe(false);

    store.setStatus("s-2", {
      kind: "thinking",
      label: "Thinking",
      updatedAt: ts,
      ownerPid: 99,
    });
    store.setStatus("s-3", {
      kind: "failed",
      label: "Failed",
      updatedAt: ts,
      ownerPid: 42,
    });

    store.clearOwnedActiveStatuses(42, "2026-12-24T12:01:00.000Z");

    expect(store.getStatus("s-1")).toEqual({
      kind: "idle",
      label: "Idle",
      updatedAt: "2026-12-24T12:01:00.000Z",
    });
    expect(store.getStatus("s-2")?.kind).toBe("thinking");
    expect(store.getStatus("s-3")?.kind).toBe("failed");

    store.deleteStatus("s-1");
    expect(store.getStatus("s-1")).toBeUndefined();
  });

  test("handles missing or corrupt session-states.json safely", () => {
    const stateDir = makeTempDir();
    const store = createSessionStatusStore({ stateDir });
    expect(store.listStatuses()).toEqual({});

    writeFileSync(store.filePath, "{not-valid-json", "utf8");
    expect(store.listStatuses()).toEqual({});

    expect(isActiveStatusKind("thinking")).toBe(true);
    expect(isActiveStatusKind("tool_calling")).toBe(true);
    expect(isActiveStatusKind("responding")).toBe(true);
    expect(isActiveStatusKind("waiting_input")).toBe(true);
    expect(isActiveStatusKind("compacting")).toBe(true);
    expect(isActiveStatusKind("stopping")).toBe(true);
    expect(isActiveStatusKind("idle")).toBe(false);
    expect(isActiveStatusKind("failed")).toBe(false);
  });
});
