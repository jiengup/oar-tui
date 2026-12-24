import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { testRender } from "@opentui/solid";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createHostController, createRuntimeCatalog } from "../../src/host/index.js";
import { createSessionIndexStore } from "../../src/storage/index.js";
import { OarTuiApp } from "../../src/tui/app.js";
import { formatSessionAge } from "../../src/tui/routes/home.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(`${os.tmpdir()}/oar-tui-home-`);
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
  test("j/k types in the prompt and navigates only after Tab moves past More to My Sessions", async () => {
    const stateDir = makeTempDir();
    const store = createSessionIndexStore(stateDir);
    for (const day of [1, 2, 3, 4, 5, 6]) {
      const id = `session-${day}`;
      const stamp = `2026-12-0${day}T12:00:00.000Z`;
      store.upsertSession({
        id, nativeSessionId: id, cwd: stateDir, runtimeId: "demo", title: `Session ${day}`,
        createdAt: stamp, updatedAt: stamp, voyageFiles: [],
      });
    }
    const runtime = scriptedRuntime({ id: "demo", turn: () => {} });
    const host = createHostController({ catalog: createRuntimeCatalog([runtime]), stateDir });
    const ui = await testRender(
      () => <OarTuiApp host={host} cwd={stateDir} initialThemeMode="dark"
        enableNativeClipboard={false} installSignalHandlers={false} />,
      { width: 64, height: 16 },
    );
    try {
      const keys = ui.mockInput;
      const frame = async (): Promise<string> => {
        await ui.renderOnce();
        return ui.captureCharFrame();
      };
      await frame();
      await keys.typeText("jk");
      expect(await frame()).toContain("│ jk");
      keys.pressArrow("left");
      keys.pressTab();
      expect(await frame()).toContain("▸ More");
      keys.pressTab();
      expect(await frame()).toContain("▸ Session 6");
      expect(ui.renderer.currentFocusedEditor).toBeNull();
      expect(ui.renderer.getCursorState().visible).toBe(false);
      keys.pressKey("x");
      await keys.pasteBracketedText("pasted");
      keys.pressKey("c", { ctrl: true });
      expect(await frame()).toContain("│ jk");
      keys.pressKey("j");
      expect(await frame()).toContain("▸ Session 5");
      keys.pressKey("k");
      expect(await frame()).toContain("▸ Session 6");
      keys.pressKey("k");
      expect(await frame()).toContain("▸ Session 2");
      ui.resize(48, 15);
      await frame();
      expect(await frame()).toContain("▸ Session 2");
      keys.pressKey("j");
      expect(await frame()).toContain("▸ Session 6");
      expect(host.getSnapshot().activeRecord).toBeNull();
      keys.pressEscape();
      await delay(40);
      expect(await frame()).not.toContain("▸ Session");
      expect(ui.renderer.getCursorState().visible).toBe(true);
      keys.pressKey("x");
      expect(await frame()).toContain("│ jxk");
      keys.pressTab();
      keys.pressTab();
      keys.pressTab();
      expect(await frame()).not.toContain("▸ Session");
      expect(ui.renderer.currentFocusedEditor?.plainText).toBe("jxk");
      keys.pressTab();
      keys.pressTab();
      keys.pressKey("k");
      expect(await frame()).toContain("▸ Session 2");
      keys.pressEnter();
      await vi.waitFor(() => { expect(host.getSnapshot().activeRecord?.id).toBe("session-2"); });
    } finally {
      await ui.dispose();
      await host.dispose("test_end");
    }
  });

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
      await keys.typeText("jk");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("│ jk");
      keys.pressKey("c", { ctrl: true });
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
      keys.pressTab();
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("▸ More");
      expect(host.store.readPreferences().defaultRuntimeId).toBe("gamma");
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

  test("shows four runtime shortcuts plus More and opens the full runtime picker without submitting", async () => {
    const stateDir = makeTempDir();
    const runtimes = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta"].map((id) =>
      scriptedRuntime({ id, turn: () => {} }));
    const host = createHostController({ catalog: createRuntimeCatalog(runtimes), stateDir });
    const ui = await testRender(
      () => <OarTuiApp host={host} cwd={stateDir} initialThemeMode="dark" initialRuntimeId="delta"
        enableNativeClipboard={false} installSignalHandlers={false} />,
      { width: 96, height: 30 },
    );
    try {
      await ui.renderOnce();
      const keys = ui.mockInput;
      await keys.typeText("keep draft");
      await ui.renderOnce();
      const home = ui.captureCharFrame();
      expect(home).toMatch(/○ alpha +○ beta +○ gamma +● delta +○ More/u);
      expect(home).not.toContain("epsilon");
      keys.pressTab();
      keys.pressEnter();
      await vi.waitFor(() => { expect(host.getSnapshot().runtimes).toHaveLength(6); });
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("Runtimes & Login");
      expect(ui.captureCharFrame()).toContain("epsilon [epsilon]");
      keys.pressKey("j");
      keys.pressEnter();
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toMatch(/○ alpha +○ beta +○ gamma +● epsilon +○ More/u);
      expect(ui.renderer.currentFocusedEditor?.plainText).toBe("keep draft");
      expect(host.getSnapshot().activeRecord).toBeNull();
      ui.resize(48, 16);
      await ui.renderOnce();
      const lines = ui.captureCharFrame().split("\n");
      const row = lines.findIndex((line) => line.includes("○ More"));
      const line = lines[row] ?? "";
      expect(line).toContain("Tab switch");
      await ui.mockMouse.click(line.indexOf("More"), row, 0, { delayMs: 0 });
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("Runtimes & Login");
    } finally {
      await ui.dispose();
      await host.dispose("test_end");
    }
  });

  test("groups the composer under 'Start building with' and lists 'My Sessions' below it", async () => {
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
      () => <OarTuiApp host={host} cwd={stateDir} initialRuntimeId="beta" initialThemeMode="dark"
        enableNativeClipboard={false} installSignalHandlers={false} />,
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
      expect(frame).toContain("My Sessions");
      expect(frame).toContain("Seeded session prompt");
      expect(frame).toContain("○ Idle");
      expect(frame).not.toContain("Recent Sessions");
      expect(frame).not.toContain("click to resume");

      const runtimesAt = frame.indexOf("Start building with");
      const composerAt = frame.indexOf("Ask beta anything");
      const sessionsAt = frame.indexOf("My Sessions");
      expect(runtimesAt).toBeGreaterThanOrEqual(0);
      expect(composerAt).toBeGreaterThan(runtimesAt);
      expect(sessionsAt).toBeGreaterThan(composerAt);
      expect(frame).toMatch(/○ alpha +● beta +○ More +Tab switch/u);
      expect(frame).toMatch(/My Sessions +Tab focus · j\/k select/u);
      await ui.mockInput.typeText("check jk");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("│ check jk");
      expect(ui.captureCharFrame()).toContain("Tab switch");
      ui.mockInput.pressKey("c", { ctrl: true });

      ui.mockInput.pressTab();
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("▸ More");
      ui.mockInput.pressTab();
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("▸ Seeded session prompt");
      const promptRow = ui.captureCharFrame().split("\n").findIndex((line) => line.includes("Ask beta anything"));
      await ui.mockMouse.click(6, promptRow, 0, { delayMs: 0 });
      await ui.renderOnce();
      expect(ui.captureCharFrame()).not.toContain("▸ Seeded session prompt");
      expect(ui.renderer.getCursorState().visible).toBe(true);
      ui.mockInput.pressTab();
      ui.mockInput.pressTab();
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
