import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { initialSessionView, type SessionView } from "@botiverse/oar/observe";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { afterEach, describe, expect, test } from "vitest";
import {
  createHostController,
  createRuntimeCatalog,
  deriveSessionStatus,
} from "../../src/host/index.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oar-tui-host-status-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("deriveSessionStatus", () => {
  const updatedAt = "2026-12-24T12:00:00.000Z";

  test("maps all OAR AgentStatus and RunningPhase variants accurately", () => {
    const base = initialSessionView();

    expect(deriveSessionStatus(base, { ownerPid: 123, updatedAt })).toEqual({
      kind: "idle",
      label: "Idle",
      updatedAt,
    });

    const failedView: SessionView = {
      ...base,
      status: {
        kind: "idle",
        lastTurnOutcome: {
          kind: "failed",
          failure: "unknown",
          reason: "boom",
        },
      },
    };
    expect(deriveSessionStatus(failedView, { ownerPid: 123, updatedAt })).toEqual({
      kind: "failed",
      label: "Failed",
      updatedAt,
    });

    const thinkingView: SessionView = {
      ...base,
      status: { kind: "running", sinceSeq: 1, phase: "thinking", lastEventAt: 100 },
    };
    expect(deriveSessionStatus(thinkingView, { ownerPid: 123, updatedAt })).toEqual({
      kind: "thinking",
      label: "Thinking",
      updatedAt,
      ownerPid: 123,
    });

    const toolView: SessionView = {
      ...base,
      status: {
        kind: "running",
        sinceSeq: 1,
        phase: { tool: "bash", callId: "c1" },
        lastEventAt: 100,
      },
    };
    expect(deriveSessionStatus(toolView, { ownerPid: 123, updatedAt })).toEqual({
      kind: "tool_calling",
      label: "Tool",
      updatedAt,
      ownerPid: 123,
    });

    const respondingView: SessionView = {
      ...base,
      status: { kind: "running", sinceSeq: 1, phase: "responding", lastEventAt: 100 },
    };
    expect(deriveSessionStatus(respondingView, { ownerPid: 123, updatedAt })).toEqual({
      kind: "responding",
      label: "Responding",
      updatedAt,
      ownerPid: 123,
    });

    const compactingView: SessionView = {
      ...base,
      status: { kind: "running", sinceSeq: 1, phase: "compacting", lastEventAt: 100 },
    };
    expect(deriveSessionStatus(compactingView, { ownerPid: 123, updatedAt })).toEqual({
      kind: "compacting",
      label: "Compacting",
      updatedAt,
      ownerPid: 123,
    });

    const stoppingView: SessionView = {
      ...base,
      status: {
        kind: "running",
        sinceSeq: 1,
        phase: "thinking",
        stop: { pendingAbortIds: ["req-1"], abortedOnExit: false },
        lastEventAt: 100,
      },
    };
    expect(deriveSessionStatus(stoppingView, { ownerPid: 123, updatedAt })).toEqual({
      kind: "stopping",
      label: "Stopping",
      updatedAt,
      ownerPid: 123,
    });

    const waitingView: SessionView = {
      ...thinkingView,
      pendingRequests: [
        {
          requestId: "req-1",
          type: "approval",
          sessionId: "s1",
          agentPath: [],
          seq: 2,
        },
      ],
    };
    expect(deriveSessionStatus(waitingView, { ownerPid: 123, updatedAt })).toEqual({
      kind: "waiting_input",
      label: "Waiting",
      updatedAt,
      ownerPid: 123,
    });

    // Settled mode downgrades running/waiting to idle, while preserving failed outcomes.
    expect(deriveSessionStatus(waitingView, { settled: true, updatedAt })).toEqual({
      kind: "idle",
      label: "Idle",
      updatedAt,
    });
    expect(deriveSessionStatus(failedView, { settled: true, updatedAt })).toEqual({
      kind: "failed",
      label: "Failed",
      updatedAt,
    });
  });
});

describe("HostController session status persistence", () => {
  test("updates snapshot.sessionStatuses live during turns and settles on dispose", async () => {
    const stateDir = makeTempDir();
    const gate = Promise.withResolvers<void>();
    const rt = scriptedRuntime({
      id: "demo",
      turn: async (turn) => {
        turn.say("Working...");
        await gate.promise;
      },
    });

    const host = createHostController({
      catalog: createRuntimeCatalog([rt]),
      stateDir,
    });

    try {
      const record = await host.openNewSession({ runtimeId: "demo", cwd: stateDir });
      expect(host.getSnapshot().sessionStatuses[record.id]?.kind).toBe("idle");

      const observedKinds: string[] = [];
      const unsub = host.subscribe((snap) => {
        const kind = snap.sessionStatuses[record.id]?.kind;
        if (kind !== undefined && observedKinds.at(-1) !== kind) {
          observedKinds.push(kind);
        }
      });

      await host.deliverInput("Run a turn");
      await delay(30);

      expect(observedKinds.some((k) => k === "thinking" || k === "responding")).toBe(true);
      expect(host.statusStore.getStatus(record.id)?.ownerPid).toBe(process.pid);

      gate.resolve();
      await delay(30);
      unsub();

      expect(host.getSnapshot().sessionStatuses[record.id]?.kind).toBe("idle");
    } finally {
      await host.dispose("test_end");
    }
  });
});
