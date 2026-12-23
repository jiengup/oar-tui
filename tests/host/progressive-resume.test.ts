import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { AvailableInstallation, Runtime } from "@botiverse/oar/capabilities";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { afterEach, describe, expect, test } from "vitest";
import { createHostController, createRuntimeCatalog, type SessionConnectionMode } from "../../src/host/index.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oar-tui-prog-resume-"));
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

describe("Progressive resume & session cache integration", () => {
  test("emits mode=resuming with cached history immediately before runtime handshake resolves", async () => {
    const dir = makeTempDir();
    const handshakeGate = Promise.withResolvers<void>();

    const base = scriptedRuntime({
      id: "fast-rt",
      turn: (turn) => {
        turn.say(`Answer: ${turn.input}`);
      },
    });

    const rt: Runtime = {
      ...base,
      session: async (installation, options, context) => {
        if (options.resume !== undefined) {
          await handshakeGate.promise;
        }
        return base.session(installation, options, context);
      },
    };

    // Process 1: open session, run a turn, dispose cleanly (warms L2 disk cache).
    const host1 = createHostController({ catalog: createRuntimeCatalog([rt]), stateDir: dir });
    const record = await host1.openNewSession({ runtimeId: "fast-rt", cwd: dir, model: "m-fast" });
    await host1.deliverInput("Remember this message");
    await delay(40);
    await host1.dispose("user_exit");

    // Process 2: fresh HostController on the same stateDir (empty L1 memory, warm L2 disk).
    const host2 = createHostController({ catalog: createRuntimeCatalog([rt]), stateDir: dir });
    const observedModes: SessionConnectionMode[] = [];
    host2.subscribe((snap) => {
      observedModes.push(snap.mode);
    });

    try {
      const diskCheck = host2.cache.get(record.id, record.voyageFiles);
      expect(diskCheck.hit && diskCheck.source).toBe("disk");
      host2.cache.clearMemory();

      const resumePromise = host2.resumeStoredSession({ storedId: record.id });
      await delay(20);

      // Handshake is still blocked, yet UI snapshot already has full history and mode="resuming".
      const mid = host2.getSnapshot();
      expect(mid.mode).toBe("resuming");
      expect(mid.runtimeId).toBe("fast-rt");
      expect(mid.activeRecord?.title).toBe("Remember this message");
      expect(mid.view.messages.filter((m) => m.kind === "turn").length).toBe(1);

      // Unblock handshake and verify live transition + follow-up turn.
      handshakeGate.resolve();
      await resumePromise;

      expect(host2.getSnapshot().mode).toBe("live");
      expect(observedModes).toContain("resuming");
      expect(observedModes.at(-1)).toBe("live");

      await host2.deliverInput("Second turn after cache resume");
      await delay(40);
      expect(host2.getSnapshot().view.messages.filter((m) => m.kind === "turn").length).toBe(2);
    } finally {
      handshakeGate.resolve();
      await host2.dispose();
    }
  });

  test("resume does not wait for unrelated slow runtimes and coalesces installation probes", async () => {
    const dir = makeTempDir();
    const slowRuntimeGate = Promise.withResolvers<AvailableInstallation>();
    let targetInstallCalls = 0;

    const baseTarget = scriptedRuntime({
      id: "target-rt",
      turn: (turn) => {
        turn.say(`Echo: ${turn.input}`);
      },
    });
    const targetRt: Runtime = {
      ...baseTarget,
      installation: async () => {
        targetInstallCalls += 1;
        await delay(15);
        return { kind: "available", via: "bundled" };
      },
      authStatus: async () => {
        await slowRuntimeGate.promise;
        return { kind: "logged_in", source: "test" };
      },
    };

    const baseSlow = scriptedRuntime({ id: "slow-other-rt", turn: () => {} });
    const slowOtherRt: Runtime = {
      ...baseSlow,
      installation: async () => slowRuntimeGate.promise,
    };

    // Create a stored session first.
    const setupHost = createHostController({ catalog: createRuntimeCatalog([baseTarget]), stateDir: dir });
    const record = await setupHost.openNewSession({ runtimeId: "target-rt", cwd: dir });
    await setupHost.deliverInput("Stored turn");
    await delay(40);
    await setupHost.dispose();

    const host = createHostController({
      catalog: createRuntimeCatalog([targetRt, slowOtherRt]),
      stateDir: dir,
    });

    try {
      // Launch probeRuntimes() in background (blocked on slow-other-rt & authStatus).
      const probePromise = host.probeRuntimes();
      // Resume must finish without waiting for slowOtherRt or targetRt.authStatus.
      await host.resumeStoredSession({ storedId: record.id });

      expect(host.getSnapshot().mode).toBe("live");
      expect(targetInstallCalls).toBe(1);

      slowRuntimeGate.resolve({ kind: "available", via: "bundled" });
      await probePromise;
    } finally {
      slowRuntimeGate.resolve({ kind: "available", via: "bundled" });
      await host.dispose();
    }
  });

  test("degrades from resuming to readonly_replay when target runtime installation is unavailable", async () => {
    const dir = makeTempDir();
    const base = scriptedRuntime({
      id: "vanishing-rt",
      turn: (turn) => {
        turn.say(`Saved: ${turn.input}`);
      },
    });

    const setupHost = createHostController({ catalog: createRuntimeCatalog([base]), stateDir: dir });
    const record = await setupHost.openNewSession({ runtimeId: "vanishing-rt", cwd: dir });
    await setupHost.deliverInput("History survives");
    await delay(40);
    await setupHost.dispose();

    const missingRt: Runtime = {
      ...base,
      installation: async () => ({ kind: "not_found" }),
    };
    const host = createHostController({ catalog: createRuntimeCatalog([missingRt]), stateDir: dir });

    try {
      await host.resumeStoredSession({ storedId: record.id });
      const snap = host.getSnapshot();
      expect(snap.mode).toBe("readonly_replay");
      expect(snap.error?.kind).toBe("runtime_unavailable");
      expect(snap.view.messages.filter((m) => m.kind === "turn").length).toBe(1);
    } finally {
      await host.dispose();
    }
  });
});
