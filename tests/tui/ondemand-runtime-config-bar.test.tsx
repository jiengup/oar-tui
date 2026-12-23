import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Runtime } from "@botiverse/oar/capabilities";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { testRender } from "@opentui/solid";
import { afterEach, describe, expect, test } from "vitest";
import { createHostController, createRuntimeCatalog } from "../../src/host/index.js";
import { OarTuiApp } from "../../src/tui/app.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oar-tui-ondemand-"));
  tempDirs.push(dir);
  return dir;
}

async function settleUi(renderOnce: () => Promise<void>, waitMs = 30): Promise<void> {
  await delay(waitMs);
  await renderOnce();
  await delay(10);
  await renderOnce();
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("on-demand runtime probing, persisted preferences, and ComposerConfigBar", () => {
  test("does not probe runtimes on startup, selects persisted preferences, and renders config bar above composer", async () => {
    const stateDir = makeTempDir();
    let alphaProbes = 0;
    let betaProbes = 0;
    const baseAlpha = scriptedRuntime({ id: "alpha", turn: (t) => { t.say("ok"); } });
    const baseBeta = scriptedRuntime({ id: "beta", model: "beta-max", turn: (t) => { t.say("from beta"); } });

    const alpha: Runtime = {
      ...baseAlpha,
      installation: async () => {
        alphaProbes += 1;
        return { kind: "available", via: "executable", command: "/bin/alpha", version: "9.9.9" };
      },
    };
    const beta: Runtime = {
      ...baseBeta,
      installation: async () => {
        betaProbes += 1;
        return { kind: "available", via: "executable", command: "/bin/beta", version: "8.8.8" };
      },
      session: async (inst, opts) => {
        const { effort: _ignoredEffort, ...rest } = opts;
        const session = await baseBeta.session(inst, rest);
        return session;
      },
    };

    const seedHost = createHostController({ catalog: createRuntimeCatalog([alpha, beta]), stateDir });
    seedHost.updatePreferences({ defaultRuntimeId: "beta", defaultModel: "beta-max", defaultEffort: "high" });
    await seedHost.dispose("seed");

    const host = createHostController({ catalog: createRuntimeCatalog([alpha, beta]), stateDir });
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

    try {
      await settleUi(ui.renderOnce, 40);
      expect(alphaProbes).toBe(0);
      expect(betaProbes).toBe(0);

      const homeFrame = ui.captureCharFrame();
      expect(homeFrame).not.toContain("Probing installed runtimes");
      expect(homeFrame).not.toContain("9.9.9");
      expect(homeFrame).not.toContain("8.8.8");
      expect(homeFrame).toContain("● beta");
      expect(homeFrame).toContain("Runtime beta");
      expect(homeFrame).toContain("Model beta-max");
      expect(homeFrame).toContain("Effort high");

      await ui.mockInput.typeText("Hello");
      ui.mockInput.pressEnter();
      await settleUi(ui.renderOnce, 80);

      const sessionFrame = ui.captureCharFrame();
      expect(sessionFrame).toContain("Runtime beta");
      expect(sessionFrame).toContain("Model beta-max");
      expect(sessionFrame).toContain("Effort high");
    } finally {
      await host.dispose("test_cleanup");
      ui.renderer.destroy();
    }
  });

  test("probes runtimes on demand with loading indicator when /runtime is opened and persists selection", async () => {
    const stateDir = makeTempDir();
    const probeGate = Promise.withResolvers<void>();

    let probeCalls = 0;
    const baseAlpha = scriptedRuntime({ id: "alpha", turn: (t) => { t.say("ok"); } });
    const baseBeta = scriptedRuntime({ id: "beta", turn: (t) => { t.say("ok"); } });

    const alpha: Runtime = {
      ...baseAlpha,
      installation: async () => {
        probeCalls += 1;
        await probeGate.promise;
        return { kind: "available", via: "executable", command: "/bin/alpha", version: "1.2.3" };
      },
      authStatus: async () => ({ kind: "logged_in", source: "test" }),
    };
    const beta: Runtime = {
      ...baseBeta,
      installation: async () => {
        probeCalls += 1;
        await probeGate.promise;
        return { kind: "available", via: "executable", command: "/bin/beta", version: "4.5.6" };
      },
      authStatus: async () => ({ kind: "logged_in", source: "test" }),
    };

    const host = createHostController({ catalog: createRuntimeCatalog([alpha, beta]), stateDir });
    const ui = await testRender(
      () => (
        <OarTuiApp
          host={host}
          cwd={stateDir}
          initialThemeMode="light"
          enableNativeClipboard={false}
          installSignalHandlers={false}
        />
      ),
      { width: 96, height: 24 },
    );

    try {
      await settleUi(ui.renderOnce, 30);
      expect(probeCalls).toBe(0);

      await ui.mockInput.typeText("/runtime");
      ui.mockInput.pressEnter();
      await settleUi(ui.renderOnce, 30);

      expect(probeCalls).toBe(2);
      const loadingFrame = ui.captureCharFrame();
      expect(loadingFrame).toContain("Runtimes & Login");
      expect(loadingFrame).toContain("Loading runtime details...");

      probeGate.resolve();
      await settleUi(ui.renderOnce, 50);

      const loadedFrame = ui.captureCharFrame();
      expect(loadedFrame).not.toContain("Loading runtime details...");
      expect(loadedFrame).toContain("1.2.3");
      expect(loadedFrame).toContain("4.5.6");
      expect(loadedFrame).toContain("logged_in");

      ui.mockInput.pressKey("j");
      await ui.renderOnce();
      ui.mockInput.pressEnter();
      await settleUi(ui.renderOnce, 30);

      expect(host.store.readPreferences().defaultRuntimeId).toBe("beta");
      expect(ui.captureCharFrame()).toContain("Runtime beta");
    } finally {
      probeGate.resolve();
      await host.dispose("test_cleanup");
      ui.renderer.destroy();
    }
  });
});
