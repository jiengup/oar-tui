import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Runtime } from "@botiverse/oar/capabilities";
import { createSessionKernel, sealSession, type SessionKernel } from "@botiverse/oar/kernel";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { expect, onTestFinished, test } from "vitest";
import { createHostController, createRuntimeCatalog, type HostController, type OpenNewSessionInput } from "../../src/host/index.js";

type SessionOptions = Parameters<Runtime["session"]>[1];

interface Fixture {
  readonly host: HostController;
  readonly open: OpenNewSessionInput;
  readonly resumed: SessionOptions[];
}

function setup(report: (kernel: SessionKernel) => void | Promise<void>, reject = false): Fixture {
  const stateDir = mkdtempSync(join(tmpdir(), "oar-config-"));
  const resumed: SessionOptions[] = [];
  const runtime: Runtime = {
    ...scriptedRuntime({ id: "demo", turn: () => {} }),
    session: async (_installation, options) => {
      if (options.resume !== undefined) { resumed.push(options); }
      const kernel = createSessionKernel(options.resume);
      kernel.opened({ requested: "auto", placement: "in_process" });
      const session = sealSession({
        id: kernel.sessionId,
        capabilities: { queue: { durable: false }, attribution: "none", images: false },
        rawEvents: (observer, cursor) => kernel.rawEvents(observer, cursor),
        graph: () => kernel.graph(),
        records: () => kernel.records(),
        prompt: async (input) => kernel.control({ kind: "prompt", input }, () => ({ kind: "accepted" })),
        queue: async (input) => kernel.control({ kind: "queue", input }, () => ({ kind: "accepted" })),
        abort: async () => kernel.control({ kind: "abort" }, () => ({ kind: "accepted" })),
        configure: async (configuration) => kernel.control({ kind: "configure", configuration }, async () => {
          await report(kernel);
          return reject ? { kind: "rejected", code: "busy", reason: "busy" } : { kind: "accepted" };
        }),
        dispose: async () => { kernel.processExited(0); },
      });
      return session;
    },
  };
  const host = createHostController({ catalog: createRuntimeCatalog([runtime]), stateDir });
  const open = { runtimeId: runtime.id, cwd: stateDir, model: "old", effort: "high", serviceTier: "fast" };
  onTestFinished(async () => {
    await host.dispose();
    rmSync(stateDir, { recursive: true, force: true });
  });
  return { host, open, resumed };
}

test("accepted configuration persists the effective values and restores them on resume", async () => {
  const { host, open, resumed } = setup((kernel) => {
    kernel.frame({ type: "settings", native: {}, events: [
      { kind: "model", model: "canonical" },
      { kind: "effort", effort: "low" },
      { kind: "service_tier", serviceTier: "default" },
    ] });
  });
  const record = await host.openNewSession(open);
  await host.configureSession({ model: "alias", effort: "high" });
  const effective = { model: "canonical", effort: "low", serviceTier: "default" };
  expect(host.getSnapshot().activeRecord).toMatchObject(effective);
  expect(host.getSnapshot().sessions[0]).toEqual(host.store.getSession(record.id));
  await host.resumeStoredSession({ storedId: record.id });
  expect(resumed[0]).toMatchObject(effective);
});

test("a model switch can clear effort even when no previous level was reported", async () => {
  const { host, open, resumed } = setup((kernel) => {
    kernel.frame({ type: "settings", native: {}, events: [
      { kind: "model", model: "simple" }, { kind: "effort", effort: null },
    ] });
  });
  const record = await host.openNewSession(open);
  await host.configureSession({ model: "simple" });
  expect(host.getSnapshot().activeRecord).not.toHaveProperty("effort");
  expect(host.store.getSession(record.id)).not.toHaveProperty("effort");
  await host.resumeStoredSession({ storedId: record.id });
  expect(resumed[0]).not.toHaveProperty("effort");
});

test("unreported fields survive a partial change but an accepted explicit clear removes effort", async () => {
  const { host, open } = setup((kernel) => {
    kernel.frame({ type: "settings", native: {}, events: [{ kind: "effort", effort: null }] }, { agentPath: ["child"] });
  });
  const record = await host.openNewSession(open);
  await host.configureSession({ model: "alias" });
  expect(host.store.getSession(record.id)).toMatchObject(open);
  await host.configureSession({ effort: null });
  expect(host.store.getSession(record.id)).not.toHaveProperty("effort");
});

test("a rejected change leaves storage and active metadata untouched", async () => {
  const { host, open } = setup(() => {}, true);
  const record = await host.openNewSession(open);
  const outcome = await host.configureSession({ model: "other" });
  expect(outcome?.kind).toBe("rejected");
  expect(host.getSnapshot().activeRecord).toBe(record);
  expect(host.store.getSession(record.id)).toEqual(record);
});

test.each(["switch", "reopen"])("a delayed acceptance cannot write after a %s", async (action) => {
  const gate = Promise.withResolvers<void>();
  const { host, open } = setup(async (kernel) => {
    kernel.frame({ type: "settings", native: {}, events: [{ kind: "model", model: "late" }] });
    await gate.promise;
  });
  const original = await host.openNewSession(open);
  const pending = host.configureSession({ model: "late" });
  const next = action === "switch"
    ? await host.openNewSession({ ...open, model: "other" })
    : await host.resumeStoredSession({ storedId: original.id });
  gate.resolve();
  const outcome = await pending;
  expect(outcome?.kind).toBe("accepted");
  expect(host.getSnapshot().activeRecord).toBe(next);
  expect(host.store.getSession(next.id)).toEqual(next);
});
