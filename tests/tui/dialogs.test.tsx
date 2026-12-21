import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import type { ListModelsResult, LoginResult, ProviderLoginInteraction } from "@botiverse/oar";
import type { Runtime } from "@botiverse/oar/capabilities";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { testRender } from "@opentui/solid";
import { afterEach, describe, expect, test } from "vitest";
import { createHostController, createRuntimeCatalog } from "../../src/host/index.js";
import { OarTuiApp } from "../../src/tui/app.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(`${tmpdir()}/oar-tui-dialogs-`);
  tempDirs.push(dir);
  return dir;
}

async function settleUi(renderOnce: () => Promise<void>, waitMs = 60): Promise<void> {
  await delay(waitMs);
  await renderOnce();
}

function makeRichRuntime(options: {
  readonly id: string;
  readonly models?: ListModelsResult;
  readonly onLogin?: (interaction: ProviderLoginInteraction) => Promise<LoginResult>;
}): Runtime {
  const base = scriptedRuntime({
    id: options.id,
    turn: (turn) => {
      turn.say(`Reply: ${turn.input}`);
    },
  });
  return {
    ...base,
    ...(options.models === undefined
      ? {}
      : {
          listModels: async (): Promise<ListModelsResult> => options.models ?? { kind: "ok", models: [] },
        }),
    ...(options.onLogin === undefined
      ? {}
      : {
          login: async (_inst, interaction): Promise<LoginResult> => {
            if (options.onLogin === undefined) {
              return { kind: "logged_in" };
            }
            return options.onLogin(interaction);
          },
        }),
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("M4 interactive dialogs", () => {
  test("ModelDialog loads models, steps through effort & serviceTier, and applies selection", async () => {
    const stateDir = makeTempDir();
    const runtime = makeRichRuntime({
      id: "alpha",
      models: {
        kind: "ok",
        models: [
          {
            id: "alpha-pro",
            displayName: "Alpha Pro",
            default: true,
            effortLevels: ["low", "high"],
            defaultEffort: "high",
            serviceTiers: ["standard", "priority"],
            defaultServiceTier: "priority",
          },
        ],
      },
    });

    const host = createHostController({
      catalog: createRuntimeCatalog([runtime]),
      stateDir,
    });

    const testSetup = await testRender(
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
      { width: 96, height: 28 },
    );

    const renderOnce = async (): Promise<void> => {
      await testSetup.renderOnce();
    };

    try {
      await settleUi(renderOnce, 50);
      await testSetup.mockInput.typeText("/model");
      testSetup.mockInput.pressEnter();
      await settleUi(renderOnce, 60);

      expect(testSetup.captureCharFrame()).toContain("Model & Reasoning");
      expect(testSetup.captureCharFrame()).toContain("Alpha Pro");

      // Pick Alpha Pro -> effort step
      testSetup.mockInput.pressEnter();
      await settleUi(renderOnce, 40);
      expect(testSetup.captureCharFrame()).toContain("Select reasoning effort");
      expect(testSetup.captureCharFrame()).toContain("high");

      // Pick effort -> service tier step
      testSetup.mockInput.pressEnter();
      await settleUi(renderOnce, 40);
      expect(testSetup.captureCharFrame()).toContain("Select service tier");
      expect(testSetup.captureCharFrame()).toContain("priority");

      // Pick tier -> closes dialog and shows toast
      testSetup.mockInput.pressEnter();
      await settleUi(renderOnce, 40);
      const afterFrame = testSetup.captureCharFrame();
      expect(afterFrame).not.toContain("Model & Reasoning");
      expect(afterFrame).toContain("alpha-pro");
    } finally {
      if (!testSetup.renderer.isDestroyed) {
        testSetup.renderer.destroy();
      }
      await host.dispose("cleanup");
    }
  });

  test("RuntimeLoginDialog renders device_code + auth_url and masks secret prompts", async () => {
    const stateDir = makeTempDir();
    let receivedSecret = "";
    const runtime = makeRichRuntime({
      id: "beta",
      onLogin: async (interaction) => {
        interaction.onEvent({
          kind: "device_code",
          userCode: "ABCD-1234",
          verificationUri: "https://auth.example.test/device",
        });
        interaction.onEvent({
          kind: "auth_url",
          url: "https://auth.example.test/start",
          instructions: "Paste callback token",
        });
        receivedSecret = await interaction.prompt({
          kind: "secret",
          message: "Paste API token",
        });
        return { kind: "logged_in" };
      },
    });

    const host = createHostController({
      catalog: createRuntimeCatalog([runtime]),
      stateDir,
    });

    const testSetup = await testRender(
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
      { width: 96, height: 28 },
    );

    const renderOnce = async (): Promise<void> => {
      await testSetup.renderOnce();
    };

    try {
      await settleUi(renderOnce, 50);
      await testSetup.mockInput.typeText("/login");
      testSetup.mockInput.pressEnter();
      await settleUi(renderOnce, 60);

      const loginFrame = testSetup.captureCharFrame();
      expect(loginFrame).toContain("Runtimes & Login");
      expect(loginFrame).toContain("ABCD-1234");
      expect(loginFrame).toContain("Paste API token");

      await testSetup.mockInput.typeText("sk-secret-999");
      await settleUi(renderOnce, 30);
      const maskedFrame = testSetup.captureCharFrame();
      expect(maskedFrame).not.toContain("sk-secret-999");
      expect(maskedFrame).toContain("••••");

      testSetup.mockInput.pressEnter();
      await settleUi(renderOnce, 60);
      expect(receivedSecret).toBe("sk-secret-999");
      expect(testSetup.captureCharFrame()).toContain("Result: logged_in");
    } finally {
      if (!testSetup.renderer.isDestroyed) {
        testSetup.renderer.destroy();
      }
      await host.dispose("cleanup");
    }
  });

  test("SessionDialog lists stored sessions and resumes selected session on Enter", async () => {
    const stateDir = makeTempDir();
    const runtime = makeRichRuntime({ id: "gamma" });
    const host = createHostController({
      catalog: createRuntimeCatalog([runtime]),
      stateDir,
    });

    await host.openNewSession({ runtimeId: "gamma", cwd: stateDir, title: "First session" });
    await host.deliverInput("Remember alpha");
    await delay(50);
    await host.dispose("pause");

    const testSetup = await testRender(
      () => (
        <OarTuiApp
          host={host}
          cwd={stateDir}
          initialRuntimeId="gamma"
          initialThemeMode="dark"
          enableNativeClipboard={false}
          installSignalHandlers={false}
        />
      ),
      { width: 96, height: 28 },
    );

    const renderOnce = async (): Promise<void> => {
      await testSetup.renderOnce();
    };

    try {
      await settleUi(renderOnce, 50);
      await testSetup.mockInput.typeText("/sessions");
      testSetup.mockInput.pressEnter();
      await settleUi(renderOnce, 50);

      const pickerFrame = testSetup.captureCharFrame();
      expect(pickerFrame).toContain("Sessions");
      expect(pickerFrame).toContain("First session");

      testSetup.mockInput.pressEnter();
      await settleUi(renderOnce, 80);

      const resumedFrame = testSetup.captureCharFrame();
      expect(resumedFrame).not.toContain("Up/Down + Enter to replay");
      expect(resumedFrame).toContain("Remember alpha");
    } finally {
      if (!testSetup.renderer.isDestroyed) {
        testSetup.renderer.destroy();
      }
      await host.dispose("cleanup");
    }
  });
});
