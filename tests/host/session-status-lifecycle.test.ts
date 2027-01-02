import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import type { Runtime } from "@botiverse/oar/capabilities";
import { initialSessionView, type SessionView } from "@botiverse/oar/observe";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createHostController, createRuntimeCatalog, persistSessionStatus } from "../../src/host/index.js";
import { createSessionCache, createSessionStatusStore } from "../../src/storage/index.js";

type RuntimeSession = Awaited<ReturnType<Runtime["session"]>>;
type SessionRawEvent = Parameters<Parameters<RuntimeSession["rawEvents"]>[0]>[0];

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(`${os.tmpdir()}/oar-tui-host-status-life-`);
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makePreRespondingRuntime(id: string): Runtime {
  const base = scriptedRuntime({ id, turn: () => {} });
  return {
    ...base,
    session: async (installation, options): Promise<RuntimeSession> => {
      const inner = await base.session(installation, options);
      const prebuffered: readonly SessionRawEvent[] = [
        {
          seq: 0,
          receivedAt: 100,
          sessionId: inner.id,
          agentPath: [],
          kind: "frame",
          body: {
            type: "frame",
            native: {},
            events: [
              { kind: "turn_active" },
              { kind: "text_delta", text: "already streaming" },
            ],
          },
        },
      ];
      return {
        ...inner,
        rawEvents: (listener, query) => {
          for (const rec of prebuffered) {
            listener(rec);
          }
          return inner.rawEvents(listener, query);
        },
      };
    },
  };
}

describe("HostController session status accuracy & lifecycle", () => {
  test("persistSessionStatus compares in memory before touching disk on repeated streaming chunks", () => {
    const stateDir = makeTempDir();
    const store = createSessionStatusStore({ stateDir, isPidAlive: () => true });
    const spy = vi.spyOn(store, "setStatus");
    const respondingView: SessionView = {
      ...initialSessionView(),
      status: { kind: "running", sinceSeq: 1, phase: "responding", lastEventAt: 100 },
    };

    let statuses = persistSessionStatus(store, {}, "s-stream", respondingView, false) ?? {};
    expect(spy).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 1000; i += 1) {
      const next = persistSessionStatus(store, statuses, "s-stream", respondingView, false);
      expect(next).toBeUndefined();
      statuses = next ?? statuses;
    }
    expect(spy).toHaveBeenCalledTimes(1);
  });

  test("does not overwrite synchronously replayed Responding status back to Idle on mount", async () => {
    const stateDir = makeTempDir();
    const rt = makePreRespondingRuntime("pre-stream");
    const host = createHostController({ catalog: createRuntimeCatalog([rt]), stateDir });

    try {
      const rec = await host.openNewSession({ runtimeId: "pre-stream", cwd: stateDir });
      expect(host.getSnapshot().sessionStatuses[rec.id]?.kind).toBe("responding");
      expect(host.statusStore.getStatus(rec.id)?.kind).toBe("responding");
      expect(host.getSnapshot().view.status.kind).toBe("running");
    } finally {
      await host.dispose("test_end");
    }
  });

  test("resuming an interrupted Responding session preserves history while reporting live Idle status", async () => {
    const stateDir = makeTempDir();
    const gate = Promise.withResolvers<void>();
    let turnCount = 0;
    const rt = scriptedRuntime({
      id: "demo",
      turn: async (turn) => {
        turnCount += 1;
        if (turnCount === 1) {
          turn.say("partial response before switch");
          await gate.promise;
        }
      },
    });
    const host = createHostController({ catalog: createRuntimeCatalog([rt]), stateDir });

    try {
      const recA = await host.openNewSession({ runtimeId: "demo", cwd: stateDir, title: "Interrupted" });
      await host.deliverInput("start work");
      await vi.waitFor(() => {
        expect(host.getSnapshot().sessionStatuses[recA.id]?.kind).toBe("responding");
      });

      // Switch away to a new session while recA is mid-turn (voyage ends without turn_ended).
      await host.openNewSession({ runtimeId: "demo", cwd: stateDir, title: "Other" });
      expect(host.statusStore.getStatus(recA.id)?.kind).toBe("idle");

      // Resume recA: runtime is now idle, historical messages must stay, status must NOT regress to Responding.
      await host.resumeStoredSession({ storedId: recA.id });
      expect(host.getSnapshot().view.messages.length).toBeGreaterThan(0);
      expect(host.getSnapshot().view.status.kind).toBe("idle");
      expect(host.getSnapshot().sessionStatuses[recA.id]?.kind).toBe("idle");
      expect(host.statusStore.getStatus(recA.id)?.kind).toBe("idle");
    } finally {
      gate.resolve();
      await host.dispose("test_end");
    }
  });

  test("watchSessionStatuses refreshes on external writes and downgrades dead owner PIDs periodically", async () => {
    const stateDir = makeTempDir();
    const alivePids = new Set<number>([5555]);
    const statusStore = createSessionStatusStore({
      stateDir,
      isPidAlive: (pid) => alivePids.has(pid),
    });
    const rt = scriptedRuntime({ id: "demo", turn: () => {} });
    const host = createHostController({
      catalog: createRuntimeCatalog([rt]),
      stateDir,
      statusStore,
    });

    const stopWatch = host.watchSessionStatuses({ livenessIntervalMs: 60 });
    try {
      statusStore.setStatus("ext-session", {
        kind: "thinking",
        label: "Thinking",
        updatedAt: "2026-12-24T12:00:00.000Z",
        ownerPid: 5555,
      });

      await vi.waitFor(() => {
        expect(host.getSnapshot().sessionStatuses["ext-session"]?.kind).toBe("thinking");
      });

      // Simulate owner process exiting without writing to disk.
      alivePids.delete(5555);
      await vi.waitFor(() => {
        expect(host.getSnapshot().sessionStatuses["ext-session"]?.kind).toBe("idle");
      });
    } finally {
      stopWatch();
      await host.dispose("test_end");
    }
  });

  test("refuses resuming a session actively owned by another alive process and keeps current session intact", async () => {
    const stateDir = makeTempDir();
    const foreignPid = process.pid + 10_000;
    const alivePids = new Set<number>([process.pid, foreignPid]);
    const statusStore = createSessionStatusStore({ stateDir, isPidAlive: (pid) => alivePids.has(pid) });
    const rt = scriptedRuntime({ id: "demo", turn: (turn) => { turn.say("ok"); } });
    const host = createHostController({ catalog: createRuntimeCatalog([rt]), stateDir, statusStore });

    try {
      const target = await host.openNewSession({ runtimeId: "demo", cwd: stateDir, title: "Target" });
      const current = await host.openNewSession({ runtimeId: "demo", cwd: stateDir, title: "Current" });
      statusStore.setStatus(target.id, {
        kind: "responding", label: "Responding", updatedAt: "2027-01-02T12:00:00.000Z", ownerPid: foreignPid,
      });

      await expect(host.resumeStoredSession({ storedId: target.id })).rejects.toThrow(/another process/u);
      expect(host.getSnapshot().activeRecord?.id).toBe(current.id);
      expect(host.getSnapshot().mode).toBe("live");
      expect(host.getSnapshot().error?.kind).toBe("session_unavailable");
      expect(statusStore.getStatus(target.id)?.kind).toBe("responding");

      alivePids.delete(foreignPid);
      const resumed = await host.resumeStoredSession({ storedId: target.id });
      expect(resumed.id).toBe(target.id);
      expect(host.getSnapshot().mode).toBe("live");
    } finally {
      await host.dispose("test_end");
    }
  });

  test("resuming a released failed session does not keep new responding turns stuck at Failed", async () => {
    const stateDir = makeTempDir();
    const gate = Promise.withResolvers<void>();
    const rt = scriptedRuntime({
      id: "demo",
      turn: async (turn) => {
        turn.say("fresh response");
        await gate.promise;
      },
    });
    const cache = createSessionCache({ stateDir });
    const host = createHostController({ catalog: createRuntimeCatalog([rt]), stateDir, cache });

    try {
      const rec = await host.openNewSession({ runtimeId: "demo", cwd: stateDir, title: "Released Failed" });
      await host.dispose("simulate_release");

      const stored = host.store.getSession(rec.id);
      expect(stored).toBeDefined();
      const releasedFailedView: SessionView = {
        ...initialSessionView(rec.nativeSessionId),
        status: { kind: "idle", released: true, lastTurnOutcome: { kind: "failed", failure: "runtime_exited", reason: "prior crash" } },
      };
      cache.set(rec.id, stored?.voyageFiles ?? [], { view: releasedFailedView, tasks: new Map() });

      await host.resumeStoredSession({ storedId: rec.id });
      expect(host.getSnapshot().sessionStatuses[rec.id]?.kind).toBe("failed");

      await host.deliverInput("retry");
      await vi.waitFor(() => {
        expect(host.getSnapshot().view.status.kind).toBe("running");
        expect(host.getSnapshot().sessionStatuses[rec.id]?.kind).toBe("responding");
        expect(host.statusStore.getStatus(rec.id)?.kind).toBe("responding");
      });
    } finally {
      gate.resolve();
      await host.dispose("test_end");
    }
  });
});
