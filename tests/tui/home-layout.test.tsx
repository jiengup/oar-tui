import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { testRender } from "@opentui/solid";
import { afterEach, describe, expect, test } from "vitest";
import { createHostController, createRuntimeCatalog } from "../../src/host/index.js";
import { OarTuiApp } from "../../src/tui/app.js";
import { formatSessionAge } from "../../src/tui/routes/home.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oar-tui-home-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("formatSessionAge", () => {
  const now = Date.parse("2026-12-23T12:00:00.000Z");

  test("renders compact relative ages and falls back to the calendar date", () => {
    expect(formatSessionAge("2026-12-23T11:59:30.000Z", now)).toBe("just now");
    expect(formatSessionAge("2026-12-23T11:55:00.000Z", now)).toBe("5m ago");
    expect(formatSessionAge("2026-12-23T09:00:00.000Z", now)).toBe("3h ago");
    expect(formatSessionAge("2026-12-21T12:00:00.000Z", now)).toBe("2d ago");
    expect(formatSessionAge("2026-11-01T12:00:00.000Z", now)).toBe("2026-11-01");
  });

  test("clamps future timestamps and ignores unparsable input", () => {
    expect(formatSessionAge("2026-12-23T12:10:00.000Z", now)).toBe("just now");
    expect(formatSessionAge("not-a-date", now)).toBe("");
  });
});

describe("HomeRoute layout", () => {
  test("groups the composer under 'Start building with' and lists 'Your Sessions' below it", async () => {
    const stateDir = makeTempDir();
    const alpha = scriptedRuntime({ id: "alpha", turn: (t) => { t.say("ok"); } });
    const beta = scriptedRuntime({ id: "beta", turn: (t) => { t.say("ok"); } });

    const seed = createHostController({ catalog: createRuntimeCatalog([alpha, beta]), stateDir });
    await seed.openNewSession({ runtimeId: "alpha", cwd: stateDir });
    await seed.deliverInput("Seeded session prompt");
    await delay(30);
    await seed.dispose("seed");

    const host = createHostController({ catalog: createRuntimeCatalog([alpha, beta]), stateDir });
    const ui = await testRender(
      () => (
        <OarTuiApp
          host={host}
          cwd={stateDir}
          initialRuntimeId="beta"
          initialThemeMode="dark"
          enableNativeClipboard={false}
          installSignalHandlers={false}
        />
      ),
      { width: 100, height: 34 },
    );

    try {
      await delay(60);
      await ui.renderOnce();
      const frame = ui.captureCharFrame();

      expect(frame).toContain("oar-tui · Open Agent Runtime");
      expect(frame).toContain("Start building with beta");
      expect(frame).toContain("● beta");
      expect(frame).toContain("○ alpha");
      expect(frame).toContain("Your Sessions");
      expect(frame).toContain("Seeded session prompt");
      expect(frame).toContain("○ Idle");
      expect(frame).not.toContain("Recent Sessions");
      expect(frame).not.toContain("click to resume");

      const runtimesAt = frame.indexOf("Start building with");
      const composerAt = frame.indexOf("Ask beta anything");
      const sessionsAt = frame.indexOf("Your Sessions");
      expect(runtimesAt).toBeGreaterThanOrEqual(0);
      expect(composerAt).toBeGreaterThan(runtimesAt);
      expect(sessionsAt).toBeGreaterThan(composerAt);
    } finally {
      ui.renderer.destroy();
      await host.dispose("test_end");
    }
  });

  test("renders persisted active and failed session status indicators on Home", async () => {
    const ts = "2026-12-24T12:00:00.000Z";
    const stateDir = makeTempDir();
    const alpha = scriptedRuntime({ id: "alpha", turn: (t) => { t.say("ok"); } });
    const seed = createHostController({ catalog: createRuntimeCatalog([alpha]), stateDir });
    const recA = await seed.openNewSession({ runtimeId: "alpha", cwd: stateDir, title: "Active Session" });
    await delay(20);
    const recB = await seed.openNewSession({ runtimeId: "alpha", cwd: stateDir, title: "Failed Session" });
    await delay(20);
    await seed.dispose("seed");

    seed.statusStore.setStatus(recA.id, {
      kind: "tool_calling",
      label: "Tool",
      updatedAt: ts,
      ownerPid: process.pid,
    });
    seed.statusStore.setStatus(recB.id, {
      kind: "failed",
      label: "Failed",
      updatedAt: ts,
    });

    const host = createHostController({ catalog: createRuntimeCatalog([alpha]), stateDir });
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
      await delay(60);
      await ui.renderOnce();
      const frame = ui.captureCharFrame();
      expect(frame).toContain("Active Session");
      expect(frame).toContain("● Tool");
      expect(frame).toContain("Failed Session");
      expect(frame).toContain("● Failed");
    } finally {
      ui.renderer.destroy();
      await host.dispose("test_end");
    }
  });
});
