import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import type {
  AnswerApprovalOutcome,
  AnswerQuestionOutcome,
  ApprovalDecision,
  DeliverResult,
  UserQuestionAnswer,
} from "@botiverse/oar";
import type { PendingRequest } from "@botiverse/oar/observe";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { testRender } from "@opentui/solid";
import { afterEach, describe, expect, test } from "vitest";
import {
  createHostController,
  createRuntimeCatalog,
  type HostController,
  type HostListener,
  type HostSnapshot,
} from "../../src/host/index.js";
import { OarTuiApp } from "../../src/tui/app.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(`${tmpdir()}/oar-tui-dock-wiring-`);
  tempDirs.push(dir);
  return dir;
}

async function settleUi(renderOnce: () => Promise<void>, waitMs = 50): Promise<void> {
  await delay(waitMs);
  await renderOnce();
}

const APPROVAL_REQ: PendingRequest = {
  requestId: "apr-1",
  type: "item/commandExecution/requestApproval",
  sessionId: "sess-1",
  agentPath: [],
  seq: 10,
  body: { command: "rm -rf /tmp/demo" },
};

const QUESTION_REQ: PendingRequest = {
  requestId: "q-1",
  type: "item/tool/requestUserInput",
  sessionId: "sess-1",
  agentPath: [],
  seq: 11,
  body: {
    questions: [
      {
        id: "env",
        question: "Target env?",
        options: [{ label: "staging" }, { label: "prod" }],
      },
    ],
  },
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("InteractiveDock wiring in OarTuiApp", () => {
  test("prioritizes ApprovalDock over QuestionDock, retries rejected replies, pauses on modal, and restores composer focus", async () => {
    const stateDir = makeTempDir();
    const baseRuntime = scriptedRuntime({
      id: "demo",
      turn: (turn) => {
        turn.say(`Echo: ${turn.input}`);
      },
    });
    const baseHost = createHostController({
      catalog: createRuntimeCatalog([baseRuntime]),
      stateDir,
    });

    await baseHost.openNewSession({ runtimeId: "demo", cwd: stateDir });

    let pendingRequests: readonly PendingRequest[] = [APPROVAL_REQ, QUESTION_REQ];
    const listeners = new Set<HostListener>();
    const approvalCalls: { readonly requestId: string; readonly decision: ApprovalDecision }[] = [];
    const questionCalls: { readonly requestId: string; readonly answer: UserQuestionAnswer }[] = [];
    const deliveredInputs: string[] = [];
    let failFirstApproval = true;

    const currentSnapshot = (): HostSnapshot => {
      const snap = baseHost.getSnapshot();
      return {
        ...snap,
        view: {
          ...snap.view,
          pendingRequests,
        },
      };
    };

    const emitSnapshot = (): void => {
      const snap = currentSnapshot();
      for (const listener of listeners) {
        listener(snap);
      }
    };

    const wrappedHost: HostController = {
      ...baseHost,
      getSnapshot: currentSnapshot,
      subscribe: (listener) => {
        listeners.add(listener);
        const unsubBase = baseHost.subscribe(() => {
          emitSnapshot();
        });
        return () => {
          listeners.delete(listener);
          unsubBase();
        };
      },
      deliverInput: async (text): Promise<DeliverResult> => {
        deliveredInputs.push(text);
        return baseHost.deliverInput(text);
      },
      answerApproval: async (requestId, decision): Promise<AnswerApprovalOutcome | null> => {
        approvalCalls.push({ requestId, decision });
        if (failFirstApproval) {
          failFirstApproval = false;
          return {
            kind: "rejected",
            requestId,
            code: "error",
            reason: "Transient failure",
          };
        }
        pendingRequests = pendingRequests.filter((r) => r.requestId !== requestId);
        emitSnapshot();
        return {
          kind: "answered",
          requestId,
          seq: 12,
          response: {
            kind: "response",
            sessionId: "sess-1",
            agentPath: [],
            requestId,
            seq: 12,
            receivedAt: Date.now(),
            body: { kind: "answered", native: {} },
          },
        };
      },
      answerQuestion: async (requestId, answer): Promise<AnswerQuestionOutcome | null> => {
        questionCalls.push({ requestId, answer });
        pendingRequests = pendingRequests.filter((r) => r.requestId !== requestId);
        emitSnapshot();
        return {
          kind: "answered",
          requestId,
          seq: 13,
          response: {
            kind: "response",
            sessionId: "sess-1",
            agentPath: [],
            requestId,
            seq: 13,
            receivedAt: Date.now(),
            body: { kind: "answered", native: {} },
          },
        };
      },
    };

    const testSetup = await testRender(
      () => (
        <OarTuiApp
          host={wrappedHost}
          cwd={stateDir}
          initialRuntimeId="demo"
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
      await settleUi(renderOnce, 60);

      // 1. ApprovalDock takes priority over QuestionDock; composer is paused.
      const initialFrame = testSetup.captureCharFrame();
      expect(initialFrame).toContain("Approval 1/1");
      expect(initialFrame).toContain("rm -rf /tmp/demo");
      expect(initialFrame).not.toContain("Target env?");
      testSetup.mockInput.pressEscape();
      await settleUi(renderOnce);
      expect(testSetup.captureCharFrame()).toContain("Approval 1/1");

      // 2. Pressing 'a' submits allow_once; rejected outcome throws so user can retry.
      testSetup.mockInput.pressKey("a");
      await settleUi(renderOnce, 50);
      expect(approvalCalls).toEqual([{ requestId: "apr-1", decision: { kind: "allow_once" } }]);
      expect(testSetup.captureCharFrame()).toContain("Could not send. Try again.");
      expect(deliveredInputs).toEqual([]);

      // 3. Retry 'a' succeeds, clears approval, and QuestionDock automatically takes focus.
      testSetup.mockInput.pressKey("a");
      await settleUi(renderOnce, 60);
      expect(approvalCalls).toHaveLength(2);
      const questionFrame = testSetup.captureCharFrame();
      expect(questionFrame).toContain("Questions 1/1");
      expect(questionFrame).toContain("Target env?");

      // 4. Opening Command Palette (Ctrl+P) pauses QuestionDock; Esc returns focus to QuestionDock.
      testSetup.mockInput.pressKey("p", { ctrl: true });
      await settleUi(renderOnce, 50);
      expect(testSetup.captureCharFrame()).toContain("Command Palette");
      testSetup.mockInput.pressEscape();
      await settleUi(renderOnce, 50);
      expect(testSetup.captureCharFrame()).not.toContain("Command Palette");
      expect(testSetup.captureCharFrame()).toContain("Target env?");

      // 5. Pressing Enter selects first option ('staging') and submits QuestionDock.
      testSetup.mockInput.pressEnter();
      await settleUi(renderOnce, 60);
      expect(questionCalls).toEqual([
        {
          requestId: "q-1",
          answer: { kind: "answered", answers: { env: { selected: ["staging"] } } },
        },
      ]);
      expect(testSetup.captureCharFrame()).not.toContain("Target env?");

      // 6. Focus is restored to the composer — typing + Enter delivers a normal prompt.
      await testSetup.mockInput.typeText("Resume chat");
      testSetup.mockInput.pressEnter();
      await settleUi(renderOnce, 80);
      expect(deliveredInputs).toEqual(["Resume chat"]);
    } finally {
      if (!testSetup.renderer.isDestroyed) {
        testSetup.renderer.destroy();
      }
      await baseHost.dispose("cleanup");
    }
  });
});
