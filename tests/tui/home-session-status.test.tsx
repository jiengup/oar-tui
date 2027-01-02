import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { testRender } from "@opentui/solid";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createHostController, createRuntimeCatalog } from "../../src/host/index.js";
import { SESSION_STATUS_KINDS, createSessionStatusStore } from "../../src/storage/index.js";
import { OarTuiApp } from "../../src/tui/app.js";
import { sessionStatusIndicator } from "../../src/tui/routes/home-session-status.js";
import { DARK_THEME, LIGHT_THEME } from "../../src/tui/theme.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(`${os.tmpdir()}/oar-tui-home-status-`);
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("sessionStatusIndicator", () => {
  const ts = "2026-12-24T12:00:00.000Z";

  test("maps every SessionStatusKind to themed dot, color, and dim flag", () => {
    expect(sessionStatusIndicator(undefined, DARK_THEME)).toEqual({
      dot: "○", color: DARK_THEME.muted, label: "Idle", dim: true,
    });
    const expected = {
      idle: { dot: "○", color: DARK_THEME.muted, dim: true },
      thinking: { dot: "●", color: DARK_THEME.accent, dim: false },
      compacting: { dot: "●", color: LIGHT_THEME.accent, dim: false },
      tool_calling: { dot: "●", color: DARK_THEME.warning, dim: false },
      stopping: { dot: "●", color: LIGHT_THEME.warning, dim: false },
      responding: { dot: "●", color: LIGHT_THEME.success, dim: false },
      waiting_input: { dot: "◉", color: DARK_THEME.warning, dim: false },
      failed: { dot: "●", color: LIGHT_THEME.error, dim: false },
    } as const;

    for (const kind of SESSION_STATUS_KINDS) {
      const palette = kind === "compacting" || kind === "stopping" || kind === "responding" || kind === "failed"
        ? LIGHT_THEME
        : DARK_THEME;
      expect(sessionStatusIndicator({ kind, label: kind, updatedAt: ts }, palette)).toEqual({
        ...expected[kind],
        label: kind,
      });
    }
  });
});

describe("HomeRoute session status indicators", () => {
  test("renders persisted active and failed statuses and refreshes when owner exits while Home is open", async () => {
    const ts = "2026-12-24T12:00:00.000Z";
    const stateDir = makeTempDir();
    const alivePids = new Set<number>([7777]);
    const alpha = scriptedRuntime({ id: "alpha", turn: (t) => { t.say("ok"); } });

    const seed = createHostController({ catalog: createRuntimeCatalog([alpha]), stateDir });
    const recA = await seed.openNewSession({ runtimeId: "alpha", cwd: stateDir, title: "Active Session" });
    const recB = await seed.openNewSession({ runtimeId: "alpha", cwd: stateDir, title: "Failed Session" });
    await seed.dispose("seed");

    const statusStore = createSessionStatusStore({
      stateDir,
      isPidAlive: (pid) => alivePids.has(pid),
    });
    statusStore.setStatus(recA.id, { kind: "tool_calling", label: "Tool", updatedAt: ts, ownerPid: 7777 });
    statusStore.setStatus(recB.id, { kind: "failed", label: "Failed", updatedAt: ts });

    const host = createHostController({ catalog: createRuntimeCatalog([alpha]), stateDir, statusStore });
    const ui = await testRender(
      () => (
        <OarTuiApp
          host={host}
          cwd={stateDir}
          initialRuntimeId="alpha"
          initialThemeMode="dark"
          enableNativeClipboard={false}
          installSignalHandlers={false}
        />
      ),
      { width: 100, height: 34 },
    );

    try {
      await vi.waitFor(async () => {
        await ui.renderOnce();
        const frame = ui.captureCharFrame();
        expect(frame).toContain("Active Session");
        expect(frame).toContain("● Tool");
        expect(frame).toContain("Failed Session");
        expect(frame).toContain("● Failed");
      });

      // Owner process exits while Home remains open -> refreshSessionStatuses clears ghost active status.
      alivePids.delete(7777);
      host.refreshSessionStatuses();
      await vi.waitFor(async () => {
        await ui.renderOnce();
        expect(ui.captureCharFrame()).not.toContain("● Tool");
        expect(ui.captureCharFrame()).toContain("○ Idle");
      });
    } finally {
      ui.renderer.destroy();
      await host.dispose("test_end");
    }
  });

  test("falls back to Home when --resume is occupied, auto-clears stale occupancy banner on owner exit, and allows starting a new session", async () => {
    const ts = "2027-01-02T12:00:00.000Z";
    const stateDir = makeTempDir();
    const foreignPid = process.pid + 10_000;
    const alivePids = new Set<number>([process.pid, foreignPid]);
    const alpha = scriptedRuntime({ id: "alpha", turn: (t) => { t.say("fresh reply"); } });

    const seed = createHostController({ catalog: createRuntimeCatalog([alpha]), stateDir });
    const occupied = await seed.openNewSession({ runtimeId: "alpha", cwd: stateDir, title: "Occupied" });
    await seed.dispose("seed");

    const statusStore = createSessionStatusStore({ stateDir, isPidAlive: (pid) => alivePids.has(pid) });
    statusStore.setStatus(occupied.id, { kind: "responding", label: "Responding", updatedAt: ts, ownerPid: foreignPid });
    const host = createHostController({ catalog: createRuntimeCatalog([alpha]), stateDir, statusStore });

    const ui = await testRender(
      () => (
        <OarTuiApp
          host={host}
          cwd={stateDir}
          initialRuntimeId="alpha"
          initialResumeId={occupied.id}
          initialThemeMode="dark"
          enableNativeClipboard={false}
          installSignalHandlers={false}
        />
      ),
      { width: 100, height: 34 },
    );

    try {
      await vi.waitFor(async () => {
        await ui.renderOnce();
        const frame = ui.captureCharFrame();
        expect(frame).toContain("another process");
        expect(frame).toContain("Occupied");
      });

      // Once the foreign owner exits, refreshing statuses clears the stale occupancy banner.
      alivePids.delete(foreignPid);
      host.refreshSessionStatuses();
      await vi.waitFor(async () => {
        await ui.renderOnce();
        expect(ui.captureCharFrame()).not.toContain("another process");
        expect(ui.captureCharFrame()).toContain("○ Idle");
      });

      // Because we fell back to Home, submitting a prompt creates a live session cleanly.
      ui.mockInput.typeText("hello from home");
      ui.mockInput.pressEnter();
      await vi.waitFor(async () => {
        await ui.renderOnce();
        expect(host.getSnapshot().mode).toBe("live");
        expect(ui.captureCharFrame()).toContain("fresh reply");
      });
    } finally {
      ui.renderer.destroy();
      await host.dispose("test_end");
    }
  });
});
