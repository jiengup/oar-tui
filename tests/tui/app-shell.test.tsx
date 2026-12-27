import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { testRender } from "@opentui/solid";
import { afterEach, describe, expect, test } from "vitest";
import { createHostController, createRuntimeCatalog } from "../../src/host/index.js";
import { OarTuiApp } from "../../src/tui/app.js";
import { formatExitResumeNotice, type ExitLatch } from "../../src/tui/primitives/index.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "oar-tui-app-"));
  tempDirs.push(dir);
  return dir;
}

async function settleUi(renderOnce: () => Promise<void>, waitMs = 60): Promise<void> {
  await delay(waitMs);
  await renderOnce();
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("OarTuiApp headless behavior", () => {
  test("opens a session from HomeRoute on prompt submit, streams reply, and exits cleanly", async () => {
    const stateDir = makeTempDir();
    const demoRuntime = scriptedRuntime({
      id: "demo",
      turn: (turn) => {
        turn.say(`Hello from OAR TUI! (${turn.input})`);
      },
    });

    const host = createHostController({
      catalog: createRuntimeCatalog([demoRuntime]),
      stateDir,
    });

    let exitReason = "";
    const latchRef: { current: ExitLatch | null } = { current: null };

    const testSetup = await testRender(
      () => (
        <OarTuiApp
          host={host}
          cwd={stateDir}
          initialRuntimeId="demo"
          initialThemeMode="dark"
          enableNativeClipboard={false}
          installSignalHandlers={false}
          onExitLatch={(l) => {
            latchRef.current = l;
          }}
          onExitComplete={(reason) => {
            exitReason = reason;
          }}
        />
      ),
      { width: 90, height: 24 },
    );

    const renderOnce = async (): Promise<void> => {
      await testSetup.renderOnce();
    };

    try {
      await settleUi(renderOnce, 50);
      const homeFrame = testSetup.captureCharFrame();
      expect(homeFrame).toContain("oar-tui");
      expect(homeFrame).toContain("Start building with demo");

      await testSetup.mockInput.typeText("Say hi");
      testSetup.mockInput.pressEnter();
      await settleUi(renderOnce, 120);

      const sessionFrame = testSetup.captureCharFrame();
      expect(sessionFrame).toContain("Say hi");
      expect(sessionFrame).toContain("Hello from OAR TUI!");
      expect(sessionFrame).toContain("demo");

      await testSetup.mockInput.typeText("/help");
      testSetup.mockInput.pressEnter();
      await settleUi(renderOnce, 40);
      expect(testSetup.captureCharFrame()).toContain("Command Palette");
      testSetup.mockInput.pressEscape();
      await settleUi(renderOnce, 40);
      expect(testSetup.captureCharFrame()).not.toContain("Command Palette");
      expect(testSetup.captureCharFrame()).toContain("Hello from OAR TUI!");

      expect(latchRef.current).not.toBeNull();
      await latchRef.current?.trigger("test_done");
      expect(exitReason).toBe("test_done");
      expect(testSetup.renderer.isDestroyed).toBe(true);
    } finally {
      if (!testSetup.renderer.isDestroyed) {
        testSetup.renderer.destroy();
      }
      await host.dispose("cleanup");
    }
  });

  test("Esc returns to Home only with an empty session draft and keeps the session resumable", async () => {
    const stateDir = makeTempDir();
    const runtime = scriptedRuntime({ id: "demo", turn: (turn) => { turn.say("Saved reply"); } });
    const host = createHostController({ catalog: createRuntimeCatalog([runtime]), stateDir });
    const record = await host.openNewSession({ runtimeId: "demo", cwd: stateDir });
    await host.deliverInput("Saved prompt");
    const ui = await testRender(
      () => <OarTuiApp host={host} cwd={stateDir} initialThemeMode="dark"
        enableNativeClipboard={false} installSignalHandlers={false} />,
      { width: 96, height: 30 },
    );
    try {
      const keys = ui.mockInput;
      await settleUi(ui.renderOnce);
      expect(ui.captureCharFrame()).toContain("Saved reply");
      const checkDraft = async (draft: string): Promise<void> => {
        await keys.typeText(draft);
        keys.pressEscape();
        await settleUi(ui.renderOnce);
        expect(ui.captureCharFrame()).toContain("Saved reply");
        expect(ui.renderer.currentFocusedEditor?.plainText).toBe(draft);
        keys.pressKey("c", { ctrl: true });
      };
      await checkDraft("draft");
      await checkDraft(" ");
      keys.pressEscape();
      await settleUi(ui.renderOnce);
      expect(ui.captureCharFrame()).toContain("Start building with demo");
      expect(ui.captureCharFrame()).toContain("Saved prompt");
      expect(ui.renderer.currentFocusedEditor?.plainText).toBe("");
      expect(host.getSnapshot().activeRecord?.id).toBe(record.id);
      keys.pressTab();
      keys.pressTab();
      keys.pressEnter();
      await settleUi(ui.renderOnce);
      expect(ui.captureCharFrame()).toContain("Saved reply");
      expect(host.getSnapshot().activeRecord?.id).toBe(record.id);
    } finally {
      await ui.dispose();
      await host.dispose("cleanup");
    }
  });

  test("Ctrl+C clears composer input without exiting, and Ctrl+D exits with active session resume command", async () => {
    const stateDir = makeTempDir();
    const demoRuntime = scriptedRuntime({
      id: "demo",
      turn: (turn) => {
        turn.say(`Echo: ${turn.input}`);
      },
    });
    const host = createHostController({
      catalog: createRuntimeCatalog([demoRuntime]),
      stateDir,
    });

    let exitReason = "";
    let exitSessionId: string | null | undefined = null;

    const testSetup = await testRender(
      () => (
        <OarTuiApp
          host={host}
          cwd={stateDir}
          initialRuntimeId="demo"
          initialThemeMode="dark"
          enableNativeClipboard={false}
          installSignalHandlers={false}
          onExitComplete={(reason, sessionId) => {
            exitReason = reason;
            exitSessionId = sessionId;
          }}
        />
      ),
      { width: 90, height: 24, exitOnCtrlC: false },
    );

    const renderOnce = async (): Promise<void> => {
      await testSetup.renderOnce();
    };

    try {
      await settleUi(renderOnce, 50);

      // Type draft, press Ctrl+C -> clears draft without exiting
      await testSetup.mockInput.typeText("discard me");
      await settleUi(renderOnce, 40);
      expect(testSetup.captureCharFrame()).toContain("discard me");

      testSetup.mockInput.pressKey("c", { ctrl: true });
      await settleUi(renderOnce, 40);
      expect(testSetup.renderer.isDestroyed).toBe(false);
      expect(testSetup.captureCharFrame()).not.toContain("discard me");

      // Submit real message to create an active session
      await testSetup.mockInput.typeText("keep this");
      testSetup.mockInput.pressEnter();
      await settleUi(renderOnce, 120);
      expect(testSetup.captureCharFrame()).toContain("Echo: keep this");

      const expectedId = host.getSnapshot().activeRecord?.id ?? "";
      expect(expectedId.length).toBeGreaterThan(0);

      // Ctrl+D exits cleanly and provides sessionId for resume command
      testSetup.mockInput.pressKey("d", { ctrl: true });
      await delay(80);
      expect(exitReason).toBe("ctrl_d");
      expect(exitSessionId).toBe(expectedId);
      expect(formatExitResumeNotice(exitReason, exitSessionId)).toContain(
        `oar-tui --resume ${expectedId}`,
      );
      expect(testSetup.renderer.isDestroyed).toBe(true);
    } finally {
      if (!testSetup.renderer.isDestroyed) {
        testSetup.renderer.destroy();
      }
      await host.dispose("cleanup");
    }
  });

  test("/quit exits cleanly with active session resume command", async () => {
    const stateDir = makeTempDir();
    const demoRuntime = scriptedRuntime({
      id: "demo",
      turn: (turn) => {
        turn.say(`Done: ${turn.input}`);
      },
    });
    const host = createHostController({
      catalog: createRuntimeCatalog([demoRuntime]),
      stateDir,
    });

    let exitReason = "";
    let exitSessionId: string | null | undefined = null;

    const testSetup = await testRender(
      () => (
        <OarTuiApp
          host={host}
          cwd={stateDir}
          initialRuntimeId="demo"
          initialThemeMode="dark"
          enableNativeClipboard={false}
          installSignalHandlers={false}
          onExitComplete={(reason, sessionId) => {
            exitReason = reason;
            exitSessionId = sessionId;
          }}
        />
      ),
      { width: 90, height: 24, exitOnCtrlC: false },
    );

    const renderOnce = async (): Promise<void> => {
      await testSetup.renderOnce();
    };

    try {
      await settleUi(renderOnce, 50);
      await testSetup.mockInput.typeText("hello quit");
      testSetup.mockInput.pressEnter();
      await settleUi(renderOnce, 120);

      const expectedId = host.getSnapshot().activeRecord?.id ?? "";
      expect(expectedId.length).toBeGreaterThan(0);

      await testSetup.mockInput.typeText("/quit");
      testSetup.mockInput.pressEnter();
      await delay(80);

      expect(exitReason).toBe("user_quit");
      expect(exitSessionId).toBe(expectedId);
      expect(formatExitResumeNotice(exitReason, exitSessionId)).toContain(
        `oar-tui --resume ${expectedId}`,
      );
      expect(testSetup.renderer.isDestroyed).toBe(true);
    } finally {
      if (!testSetup.renderer.isDestroyed) {
        testSetup.renderer.destroy();
      }
      await host.dispose("cleanup");
    }
  });
});
