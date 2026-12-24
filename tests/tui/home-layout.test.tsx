import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { testRender } from "@opentui/solid";
import { afterEach, describe, expect, test, vi } from "vitest";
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
  test("Tab cycles runtimes in display order and sends the intact draft with the selected runtime", async () => {
    const stateDir = makeTempDir();
    const inputs: string[] = [];
    const runtimes = ["alpha", "beta", "gamma"].map((id) => scriptedRuntime({
      id,
      turn: (turn) => { inputs.push(`${id}:${turn.input}`); turn.say("ok"); },
    }));
    const host = createHostController({ catalog: createRuntimeCatalog(runtimes), stateDir });
    const ui = await testRender(
      () => <OarTuiApp host={host} cwd={stateDir} initialThemeMode="dark" initialRuntimeId="beta"
        initialModel="beta-max" initialEffort="high" enableNativeClipboard={false} installSignalHandlers={false} />,
      { width: 96, height: 24 },
    );
    try {
      await ui.renderOnce();
      const keys = ui.mockInput;
      keys.pressTab({ shift: true });
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("Model beta-max");
      await keys.typeText("/mo");
      keys.pressTab();
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("│ /model");
      expect(ui.captureCharFrame()).toContain("Start building with beta");
      keys.pressKey("c", { ctrl: true });
      await keys.typeText("draft");
      keys.pressArrow("left");
      const switchToNext = async (expected: string): Promise<void> => {
        keys.pressTab();
        await ui.renderOnce();
        const frame = ui.captureCharFrame();
        expect(frame).toContain(`Start building with ${expected}`);
        expect(frame).toContain(`● ${expected}`);
        expect(frame).toContain(`Runtime ${expected}`);
        expect(frame).toContain("Model default");
        expect(frame).toContain("Effort default");
        expect(host.store.readPreferences().defaultRuntimeId).toBe(expected);
      };
      await switchToNext("gamma");
      await switchToNext("alpha");
      expect(host.getSnapshot().activeRecord).toBeNull();
      keys.pressKey("x");
      keys.pressEnter();
      await vi.waitFor(() => { expect(inputs).toEqual(["alpha:drafxt"]); });
      await ui.renderOnce();
      keys.pressTab();
      await ui.renderOnce();
      expect(host.store.readPreferences().defaultRuntimeId).toBe("alpha");
    } finally {
      await ui.dispose();
      await host.dispose("test_end");
    }
  });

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
      expect(frame).not.toContain("Recent Sessions");
      expect(frame).not.toContain("click to resume");

      const runtimesAt = frame.indexOf("Start building with");
      const composerAt = frame.indexOf("Ask beta anything");
      const sessionsAt = frame.indexOf("Your Sessions");
      expect(runtimesAt).toBeGreaterThanOrEqual(0);
      expect(composerAt).toBeGreaterThan(runtimesAt);
      expect(sessionsAt).toBeGreaterThan(composerAt);
      expect(frame).toContain("Tab to switch runtime");

      ui.mockInput.pressTab();
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("Ask alpha anything");
      ui.mockInput.pressKey("p", { ctrl: true });
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("Command Palette");
      ui.mockInput.pressTab();
      await ui.renderOnce();
      expect(host.store.readPreferences().defaultRuntimeId).toBe("alpha");
    } finally {
      ui.renderer.destroy();
      await host.dispose("test_end");
    }
  });
});
