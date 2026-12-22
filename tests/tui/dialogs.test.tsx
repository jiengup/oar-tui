import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import type { ListModelsResult, LoginResult, ProviderLoginInteraction } from "@botiverse/oar";
import type { Runtime } from "@botiverse/oar/capabilities";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { testRender } from "@opentui/solid";
import { describe, expect, onTestFinished, test } from "vitest";
import { createHostController, createRuntimeCatalog } from "../../src/host/index.js";
import { OarTuiApp } from "../../src/tui/app.js";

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
  const { models, onLogin } = options;
  return {
    ...base,
    ...(models === undefined ? {} : { listModels: async (): Promise<ListModelsResult> => models }),
    ...(onLogin === undefined ? {} : {
      login: async (_inst, interaction): Promise<LoginResult> => onLogin(interaction),
    }),
  };
}

async function openDialog(
  runtimes: Runtime[],
  command: string,
  setup?: (host: ReturnType<typeof createHostController>, cwd: string) => Promise<void>,
): Promise<{
  readonly ui: Awaited<ReturnType<typeof testRender>>;
  readonly dispose: () => Promise<void>;
}> {
  const stateDir = mkdtempSync(`${tmpdir()}/oar-tui-dialogs-`);
  onTestFinished(() => { rmSync(stateDir, { recursive: true, force: true }); });
  const host = createHostController({ catalog: createRuntimeCatalog(runtimes), stateDir });
  await setup?.(host, stateDir);
  const ui = await testRender(
    () => (
      <OarTuiApp
        host={host}
        cwd={stateDir}
        initialRuntimeId={runtimes[0]?.id ?? ""}
        initialThemeMode="dark"
        enableNativeClipboard={false}
        installSignalHandlers={false}
      />
    ),
    { width: 96, height: 28 },
  );
  await settleUi(ui.renderOnce);
  await ui.mockInput.typeText(command);
  ui.mockInput.pressEnter();
  await settleUi(ui.renderOnce);
  return {
    ui,
    dispose: async () => {
      await ui.dispose();
      await host.dispose("cleanup");
    },
  };
}

describe("M4 interactive dialogs", () => {
  test("keeps every model movement visible across long lists, resize, and nested levels", async () => {
    const models = Array.from({ length: 120 }, (_, i) => ({
      id: `model-${i}`,
      displayName: `Choice-${i} ${"long ".repeat(20)}`,
      effortLevels: ["low", "high"],
      serviceTiers: ["standard", "priority"],
    }));
    const runtime = makeRichRuntime({ id: "alpha", models: { kind: "ok", models } });
    const { ui, dispose } = await openDialog([runtime], "/model");
    try {
      for (let i = 1; i <= 24; i++) {
        ui.mockInput.pressArrow("down");
        // oxlint-disable-next-line no-await-in-loop -- Verify the native frame after each key.
        await ui.renderOnce();
        expect(ui.captureCharFrame()).toContain(`▸ Choice-${i} `);
      }
      ui.resize(70, 18);
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("▸ Choice-24 ");
      ui.mockInput.pressArrow("up");
      ui.mockInput.pressKey("k");
      ui.mockInput.pressKey("j");
      ui.mockInput.pressArrow("right");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("▸ low");
      ui.mockInput.pressKey("j");
      ui.mockInput.pressKey("l");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("▸ standard");
      ui.mockInput.pressArrow("left");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("▸ high");
      ui.mockInput.pressKey("h");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("▸ Choice-23 ");
      ui.mockInput.pressKey("h");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).not.toContain("Model & Reasoning");
    } finally {
      await dispose();
    }
  });

  test("navigates the palette and its child dialogs without stealing filter text", async () => {
    const { ui, dispose } = await openDialog([makeRichRuntime({ id: "alpha" })], "/help");
    try {
      ui.mockInput.pressKey("j");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("▸ /runtime");
      ui.mockInput.pressKey("l");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("Runtimes & Login");
      ui.mockInput.pressKey("h");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("▸ /runtime");
      ui.mockInput.pressKey("k");
      ui.mockInput.pressKey("k");
      ui.mockInput.pressKey("l");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("▸ /quit");
      await ui.mockInput.typeText("/hjkl");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("Filter: hjkl");
    } finally {
      await dispose();
    }
  });

  test("navigates runtimes and login choices, returning to the runtime list on h", async () => {
    let answer = "";
    const beta = makeRichRuntime({
      id: "beta",
      onLogin: async (interaction) => {
        answer = await interaction.prompt({
          kind: "select",
          message: "Choose provider",
          options: [{ id: "a", label: "First" }, { id: "b", label: "Second" }],
        });
        return { kind: "logged_in" };
      },
    });
    const { ui, dispose } = await openDialog([makeRichRuntime({ id: "alpha" }), beta], "/runtime");
    try {
      ui.mockInput.pressKey("j");
      ui.mockInput.pressKey("l");
      await settleUi(ui.renderOnce);
      expect(ui.captureCharFrame()).toContain("Choose provider");
      ui.mockInput.pressKey("k");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("▸ Second");
      ui.mockInput.pressKey("h");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).not.toContain("Choose provider");
      expect(ui.captureCharFrame()).toContain("Runtimes & Login");
      ui.mockInput.pressArrow("right");
      await settleUi(ui.renderOnce);
      ui.mockInput.pressKey("j");
      ui.mockInput.pressKey("l");
      await settleUi(ui.renderOnce);
      expect(answer).toBe("b");
    } finally {
      await dispose();
    }
  });

  test("ModelDialog loads models, steps through effort & serviceTier, and applies selection", async () => {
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

    const { ui, dispose } = await openDialog([runtime], "/model");
    try {
      expect(ui.captureCharFrame()).toContain("Model & Reasoning");
      expect(ui.captureCharFrame()).toContain("Alpha Pro");

      ui.mockInput.pressEnter();
      await settleUi(ui.renderOnce, 40);
      expect(ui.captureCharFrame()).toContain("Select reasoning effort");
      expect(ui.captureCharFrame()).toContain("high");

      ui.mockInput.pressEnter();
      await settleUi(ui.renderOnce, 40);
      expect(ui.captureCharFrame()).toContain("Select service tier");
      expect(ui.captureCharFrame()).toContain("priority");

      ui.mockInput.pressEnter();
      await settleUi(ui.renderOnce, 40);
      const afterFrame = ui.captureCharFrame();
      expect(afterFrame).not.toContain("Model & Reasoning");
      expect(afterFrame).toContain("alpha-pro");
    } finally {
      await dispose();
    }
  });

  test("RuntimeLoginDialog renders device_code + auth_url and masks secret prompts", async () => {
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

    const { ui, dispose } = await openDialog([runtime], "/login");
    try {
      const loginFrame = ui.captureCharFrame();
      expect(loginFrame).toContain("Runtimes & Login");
      expect(loginFrame).toContain("ABCD-1234");
      expect(loginFrame).toContain("Paste API token");

      await ui.mockInput.typeText("hjkl-secret-999");
      await settleUi(ui.renderOnce, 30);
      const maskedFrame = ui.captureCharFrame();
      expect(maskedFrame).not.toContain("hjkl-secret-999");
      expect(maskedFrame).toContain("••••");

      ui.mockInput.pressEnter();
      await settleUi(ui.renderOnce, 60);
      expect(receivedSecret).toBe("hjkl-secret-999");
      expect(ui.captureCharFrame()).toContain("Result: logged_in");
    } finally {
      await dispose();
    }
  });

  test("SessionDialog lists stored sessions and resumes selected session on l", async () => {
    const runtime = makeRichRuntime({ id: "gamma" });
    const { ui, dispose } = await openDialog([runtime], "/sessions", async (host, cwd) => {
      await host.openNewSession({ runtimeId: "gamma", cwd, title: "Older session" });
      await host.dispose("pause");
      await host.openNewSession({ runtimeId: "gamma", cwd, title: "First session" });
      await host.deliverInput("Remember alpha");
      await delay(50);
      await host.dispose("pause");
    });
    try {
      const pickerFrame = ui.captureCharFrame();
      expect(pickerFrame).toContain("Sessions");
      expect(pickerFrame).toContain("First session");

      ui.mockInput.pressKey("j");
      await ui.renderOnce();
      expect(ui.captureCharFrame()).toContain("▸ [gamma] Older session");
      ui.mockInput.pressKey("k");
      ui.mockInput.pressKey("l");
      await settleUi(ui.renderOnce, 80);

      const resumedFrame = ui.captureCharFrame();
      expect(resumedFrame).not.toContain("Enter resume");
      expect(resumedFrame).toContain("Remember alpha");
    } finally {
      await dispose();
    }
  });
});
