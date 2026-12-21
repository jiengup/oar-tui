import { testRender } from "@opentui/solid";
import { expect, test } from "vitest";
import { createDefaultRuntimeCatalog } from "../../src/host/index.js";
import { AppShell } from "../../src/tui/app.js";

test("renders AppShell headlessly through OpenTUI native FFI", async () => {
  const catalog = createDefaultRuntimeCatalog();
  const runtimeIds = catalog.ids();

  expect(runtimeIds).toEqual(["codex", "antigravity"]);

  const testSetup = await testRender(() => <AppShell title="oar-tui" runtimeIds={runtimeIds} />, {
    width: 60,
    height: 10,
  });

  try {
    await testSetup.renderOnce();
    const frame = testSetup.captureCharFrame();
    expect(frame).toContain("oar-tui");
    expect(frame).toContain("Runtimes: codex, antigravity");
  } finally {
    testSetup.renderer.destroy();
  }
});
