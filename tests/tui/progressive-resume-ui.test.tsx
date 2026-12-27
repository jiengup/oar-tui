import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { AvailableInstallation, Runtime } from "@botiverse/oar/capabilities";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { testRender } from "@opentui/solid";
import { afterEach, describe, expect, test } from "vitest";
import { createHostController, createRuntimeCatalog } from "../../src/host/index.js";
import { OarTuiApp } from "../../src/tui/app.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oar-tui-prog-ui-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("OarTuiApp progressive resume rendering", () => {
  test("renders cached history and [reconnecting...] immediately without flashing none · Session", async () => {
    const dir = makeTempDir();
    const handshakeGate = Promise.withResolvers<void>();
    const slowProbeGate = Promise.withResolvers<AvailableInstallation>();

    const base = scriptedRuntime({
      id: "demo-rt",
      turn: (turn) => {
        turn.say(`Cached assistant reply for ${turn.input}`);
      },
    });

    // Record a session and cleanly dispose to populate L2 cache.
    const setupHost = createHostController({ catalog: createRuntimeCatalog([base]), stateDir: dir });
    const record = await setupHost.openNewSession({
      runtimeId: "demo-rt",
      cwd: dir,
      model: "demo-m1",
    });
    await setupHost.deliverInput("First user prompt");
    await delay(40);
    await setupHost.dispose();

    const targetRt: Runtime = {
      ...base,
      session: async (inst, opts, ctx) => {
        if (opts.resume !== undefined) {
          await handshakeGate.promise;
        }
        return base.session(inst, opts, ctx);
      },
    };
    const slowOtherRt: Runtime = {
      ...scriptedRuntime({ id: "slow-rt", turn: () => {} }),
      installation: async () => slowProbeGate.promise,
    };

    const host = createHostController({
      catalog: createRuntimeCatalog([targetRt, slowOtherRt]),
      stateDir: dir,
    });

    const setup = await testRender(
      () => (
        <OarTuiApp
          host={host}
          cwd={dir}
          initialResumeId={record.id}
          initialThemeMode="dark"
          enableNativeClipboard={false}
          installSignalHandlers={false}
        />
      ),
      { width: 100, height: 28 },
    );

    try {
      await delay(30);
      await setup.renderOnce();
      const resumingFrame = setup.captureCharFrame();

      expect(resumingFrame).not.toContain("none · Session");
      expect(resumingFrame.split("\n")[0]?.trim()).toBe("demo-rt · scripted-1 · First user prompt [reconnecting...]");
      expect(resumingFrame).toContain("Cached assistant reply for First user prompt");
      expect(resumingFrame).toContain("Reconnecting to session...");

      const row = resumingFrame.split("\n").findIndex((line) => line.includes("Reconnecting to session..."));
      await setup.mockMouse.click(6, row, 0, { delayMs: 0 });
      await setup.mockInput.typeText("blocked");
      await setup.mockInput.pasteBracketedText("pasted");
      setup.mockInput.pressEscape();
      await delay(40);
      await setup.renderOnce();
      expect(setup.captureCharFrame()).toContain("Reconnecting to session...");
      expect(setup.captureCharFrame()).not.toMatch(/blocked|pasted/u);

      // Complete handshake while slow-rt probe is STILL pending.
      handshakeGate.resolve();
      await delay(40);
      await setup.renderOnce();
      const liveFrame = setup.captureCharFrame();

      expect(liveFrame).not.toContain("[reconnecting...]");
      expect(liveFrame.split("\n")[0]?.trim()).toBe("demo-rt · scripted-1 · First user prompt");
      expect(liveFrame).toContain("Message the agent...");
      expect(liveFrame).toContain("Cached assistant reply for First user prompt");
      await setup.mockInput.typeText("ready");
      await setup.renderOnce();
      expect(setup.captureCharFrame()).toContain("ready");
    } finally {
      handshakeGate.resolve();
      slowProbeGate.resolve({ kind: "available", via: "bundled" });
      setup.renderer.destroy();
      await host.dispose();
    }
  });

  test("switching from /home to another stored session never flashes the previous session", async () => {
    const dir = makeTempDir();
    const disposeGate = Promise.withResolvers<void>();
    let gateNextDispose = false;

    const base = scriptedRuntime({
      id: "demo-rt",
      turn: (turn) => {
        turn.say(`Reply for ${turn.input}`);
      },
    });
    const rt: Runtime = {
      ...base,
      session: async (inst, opts, ctx) => {
        const inner = await base.session(inst, opts, ctx);
        return {
          ...inner,
          dispose: async () => {
            if (gateNextDispose) {
              gateNextDispose = false;
              await disposeGate.promise;
            }
            await inner.dispose();
          },
        };
      },
    };

    // Seed two stored sessions: Older ("Session B") and Newer ("Session A").
    const seedHost = createHostController({ catalog: createRuntimeCatalog([rt]), stateDir: dir });
    const sessionB = await seedHost.openNewSession({ runtimeId: "demo-rt", cwd: dir, title: "Session B" });
    await seedHost.deliverInput("Beta prompt");
    await delay(40);
    await seedHost.dispose("seed_b");

    const sessionA = await seedHost.openNewSession({ runtimeId: "demo-rt", cwd: dir, title: "Session A" });
    await seedHost.deliverInput("Alpha prompt");
    await delay(40);
    await seedHost.dispose("seed_a");

    const host = createHostController({ catalog: createRuntimeCatalog([rt]), stateDir: dir });
    const setup = await testRender(
      () => (
        <OarTuiApp
          host={host}
          cwd={dir}
          initialResumeId={sessionA.id}
          initialThemeMode="dark"
          enableNativeClipboard={false}
          installSignalHandlers={false}
        />
      ),
      { width: 100, height: 28 },
    );

    try {
      await delay(60);
      await setup.renderOnce();
      expect(setup.captureCharFrame()).toContain("Reply for Alpha prompt");

      // Navigate back to /home and confirm unrelated preference updates keep us on Home.
      await setup.mockInput.typeText("/home");
      setup.mockInput.pressEnter();
      await delay(30);
      await setup.renderOnce();
      expect(setup.captureCharFrame()).toContain("My Sessions");

      host.updatePreferences({ defaultRuntimeId: "demo-rt" });
      await delay(20);
      await setup.renderOnce();
      expect(setup.captureCharFrame()).toContain("My Sessions");
      expect(setup.captureCharFrame()).not.toContain("Reply for Alpha prompt");

      // Gate teardown of Session A, then open Session B from /sessions.
      gateNextDispose = true;
      const resumePromise = host.resumeStoredSession({ storedId: sessionB.id });
      await delay(25);
      await setup.renderOnce();

      const midSwitchFrame = setup.captureCharFrame();
      expect(midSwitchFrame).toContain("Session B");
      expect(midSwitchFrame).toContain("Reply for Beta prompt");
      expect(midSwitchFrame).not.toContain("Reply for Alpha prompt");
      expect(midSwitchFrame).not.toContain("Session A");

      disposeGate.resolve();
      await resumePromise;
      await delay(40);
      await setup.renderOnce();
      const finalFrame = setup.captureCharFrame();
      expect(finalFrame).toContain("Reply for Beta prompt");
      expect(finalFrame).not.toContain("[reconnecting...]");
    } finally {
      disposeGate.resolve();
      setup.renderer.destroy();
      await host.dispose();
    }
  });
});
