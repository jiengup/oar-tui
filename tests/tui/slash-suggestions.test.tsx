import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { testRender } from "@opentui/solid";
import { describe, expect, onTestFinished, test } from "vitest";
import { createHostController, createRuntimeCatalog } from "../../src/host/index.js";
import { OarTuiApp } from "../../src/tui/app.js";

async function openApp(session = false, pending?: Promise<void>) {
  const stateDir = mkdtempSync(`${tmpdir()}/oar-slash-`);
  const inputs: string[] = [];
  const runtime = scriptedRuntime({
    id: "demo",
    turn: async (turn) => {
      inputs.push(turn.input);
      turn.say("Received");
      await pending;
    },
  });
  const host = createHostController({ catalog: createRuntimeCatalog([runtime]), stateDir });
  if (session) { await host.openNewSession({ runtimeId: "demo", cwd: stateDir }); }
  const ui = await testRender(
    () => (
      <OarTuiApp
        host={host}
        cwd={stateDir}
        initialThemeMode="dark"
        enableNativeClipboard={false}
        installSignalHandlers={false}
      />
    ),
    { width: 96, height: 24 },
  );
  onTestFinished(async () => {
    await ui.dispose();
    await host.dispose("cleanup");
    rmSync(stateDir, { recursive: true, force: true });
  });
  const frame = async () => {
    await ui.renderOnce();
    return ui.captureCharFrame();
  };
  await delay(30);
  await frame();
  return { ui, keys: ui.mockInput, frame, inputs };
}

describe("Slash suggestions", () => {
  test("filters on Home, cycles selection, completes with Tab and opens the selected command", async () => {
    const { keys, frame } = await openApp();
    keys.pressKey("/");
    expect(await frame()).toContain("▸ /model");
    keys.pressArrow("down");
    expect(await frame()).toContain("▸ /runtime");
    keys.pressKey("h");
    expect(await frame()).toContain("▸ /home");
    keys.pressArrow("up");
    expect(await frame()).toContain("▸ /help");
    keys.pressTab();
    expect(await frame()).not.toContain("▸ /help");
    expect(await frame()).not.toContain("Command Palette");
    keys.pressEnter();
    expect(await frame()).toContain("Command Palette");
  });

  test("runs the highlighted command from a session and keeps history available after dismissal", async () => {
    const { keys, frame, inputs } = await openApp(true);
    await keys.typeText("/th");
    expect(await frame()).toContain("▸ /theme");
    keys.pressEnter();
    expect(await frame()).toContain("Theme: light");
    keys.pressKey("/");
    keys.pressArrow("down");
    expect(await frame()).toContain("▸ /runtime");
    keys.pressEscape();
    await delay(40);
    expect(await frame()).not.toContain("▸ /runtime");
    keys.pressArrow("up");
    expect(await frame()).toContain("/theme");
    keys.pressArrow("down");
    keys.pressKey("l");
    expect(await frame()).toContain("▸ /login");
    expect(inputs).toEqual([]);
  });

  test("keeps selection visible while resizing, and yields focus to Ctrl+P", async () => {
    const { ui, keys, frame } = await openApp();
    keys.pressKey("/");
    ui.resize(48, 12);
    keys.pressArrow("up");
    expect(await frame()).toContain("▸ /exit");
    keys.pressArrow("down");
    expect(await frame()).toContain("▸ /model");
    ui.resize(96, 24);
    keys.pressKey("p", { ctrl: true });
    expect(await frame()).toContain("Command Palette");
    expect(await frame()).not.toContain("Tab complete");
    keys.pressEscape();
    await delay(40);
    expect(await frame()).toContain("Tab complete");
  });

  test("dismisses before arming the session interrupt during a running turn", async () => {
    const release = Promise.withResolvers<void>();
    onTestFinished(() => { release.resolve(); });
    const { keys, frame } = await openApp(true, release.promise);
    await keys.typeText("start");
    keys.pressEnter();
    await delay(60);
    await keys.typeText("/mo");
    expect(await frame()).toContain("▸ /model");
    keys.pressEscape();
    await delay(40);
    const dismissed = await frame();
    expect(dismissed).not.toContain("Tab complete");
    expect(dismissed).toContain("/mo");
    expect(dismissed).not.toContain("Press Esc again");
    keys.pressEscape();
    await delay(40);
    expect(await frame()).toContain("Press Esc again");
    release.resolve();
  });

  test("clicking a suggestion fills the prompt without submitting it", async () => {
    const { ui, keys, frame } = await openApp();
    await keys.typeText("/M");
    const popup = await frame();
    const row = popup.split("\n").findIndex((line) => line.includes("▸ /model"));
    expect(row).toBeGreaterThan(0);
    await ui.mockMouse.click(6, row, 0, { delayMs: 0 });
    const draft = await frame();
    expect(draft).toContain("│ /model");
    expect(draft).not.toContain("Tab complete");
    expect(draft).not.toContain("Model & Reasoning");
  });

  test("does not complete paths, embedded slashes, or multiline drafts", async () => {
    const { keys, frame, inputs } = await openApp(true);
    await keys.typeText("/tmp/file");
    expect(await frame()).not.toContain("Tab complete");
    keys.pressEnter();
    await delay(80);
    expect(inputs).toEqual(["/tmp/file"]);
    await keys.typeText("try /mod");
    expect(await frame()).not.toContain("Tab complete");
    keys.pressEnter();
    await delay(80);
    await keys.typeText("/mo");
    keys.pressKey("j", { ctrl: true });
    expect(await frame()).not.toContain("Tab complete");
    expect(inputs).toEqual(["/tmp/file", "try /mod"]);
  });
});
