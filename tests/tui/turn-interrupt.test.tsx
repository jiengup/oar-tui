import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { testRender } from "@opentui/solid";
import { expect, test, vi } from "vitest";
import { createHostController, createRuntimeCatalog } from "../../src/host/index.js";
import { OarTuiApp } from "../../src/tui/app.js";

test.each(["Esc", "/abort"])("%s removes the live indicator without a lingering abort toast", async (method) => {
  const stateDir = mkdtempSync(`${tmpdir()}/oar-status-`);
  const release = Promise.withResolvers<void>();
  const runtime = scriptedRuntime({
    id: "demo",
    turn: async (turn) => {
      turn.say("Partial reply");
      await turn.tool("inspect_files", "{}", async () => { await release.promise; });
    },
  });
  const host = createHostController({ catalog: createRuntimeCatalog([runtime]), stateDir });
  const ui = await testRender(
    () => <OarTuiApp host={host} cwd={stateDir} initialThemeMode="dark"
      enableNativeClipboard={false} installSignalHandlers={false} />,
    { width: 96, height: 26 },
  );
  try {
    await ui.renderOnce();
    await ui.mockInput.typeText("check project");
    ui.mockInput.pressEnter();
    await vi.waitFor(async () => {
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("Running inspect_files");
    });
    const running = ui.captureCharFrame();
    expect(running.split("\n")[0]).not.toContain("Running");
    expect(running).toMatch(/check project\s+. Running inspect_files.*Partial reply/su);
    if (method === "Esc") {
      ui.mockInput.pressEscape();
      await delay(50);
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("Press Esc again");
      ui.mockInput.pressEscape();
    } else {
      await ui.mockInput.typeText(method);
      ui.mockInput.pressEnter();
    }
    await vi.waitFor(async () => {
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("Turn aborted");
    });
    expect(ui.captureCharFrame()).not.toMatch(/Running inspect_files|Abort requested|Aborting|Stopping turn|Press Esc again|Idle/u);
  } finally {
    release.resolve();
    await ui.dispose();
    await host.dispose("cleanup");
    rmSync(stateDir, { recursive: true, force: true });
  }
});
