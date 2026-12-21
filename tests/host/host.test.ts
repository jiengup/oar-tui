import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { SessionOptions } from "@botiverse/oar";
import type { AvailableInstallation, Runtime } from "@botiverse/oar/capabilities";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { afterEach, describe, expect, test } from "vitest";
import {
  buildSessionOptions,
  createHostController,
  createLoginFlowController,
  createRuntimeCatalog,
} from "../../src/host/index.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "oar-tui-host-"));
  tempDirs.push(dir);
  return dir;
}

function noopTurn(): void {
  // No-op scripted turn for capability and login tests.
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("buildSessionOptions (capability honesty)", () => {
  const available: AvailableInstallation = { kind: "available", via: "bundled" };

  test("attaches host approvals, userQuestions, endTurnProcessesOnAbort, and serviceTier when supported", () => {
    const base = scriptedRuntime({ id: "full-cap", turn: noopTurn });
    const fullCap: Runtime = {
      ...base,
      refusedSessionOptions: {},
      sessionCapabilities: () => ({ refusedSessionOptions: {} }),
    };
    const opts = buildSessionOptions(fullCap, available, {
      cwd: "/tmp/work",
      model: "m-1",
      effort: "high",
      serviceTier: "priority",
      approvalPolicy: "host",
    });

    expect(opts.approvals).toBe("host");
    expect(opts.userQuestions).toBe("host");
    expect(opts.endTurnProcessesOnAbort).toBe(true);
    expect(opts.serviceTier).toBe("priority");
    expect(opts.model).toBe("m-1");
    expect(opts.effort).toBe("high");
  });

  test("omits options declared in refusedSessionOptions without runtime.id checks", () => {
    const base = scriptedRuntime({ id: "restricted-cap", turn: noopTurn });
    const restricted: Runtime = {
      ...base,
      refusedSessionOptions: {
        approvals: "not supported",
        userQuestions: "not supported",
        serviceTier: "not supported",
        endTurnProcessesOnAbort: "not supported",
      },
      sessionCapabilities: () => ({
        refusedSessionOptions: {
          approvals: "not supported",
          userQuestions: "not supported",
          serviceTier: "not supported",
          endTurnProcessesOnAbort: "not supported",
        },
      }),
    };

    const opts = buildSessionOptions(restricted, available, {
      cwd: "/tmp/work",
      model: "m-2",
      effort: "medium",
      serviceTier: "priority",
      approvalPolicy: "host",
    });

    expect(opts.approvals).toBeUndefined();
    expect(opts.userQuestions).toBeUndefined();
    expect(opts.serviceTier).toBeUndefined();
    expect(opts.endTurnProcessesOnAbort).toBeUndefined();
    expect(opts.model).toBe("m-2");
    expect(opts.effort).toBe("medium");
  });

  test("omits approvals when approvalPolicy is auto", () => {
    const base = scriptedRuntime({ id: "auto-cap", turn: noopTurn });
    const fullCap: Runtime = {
      ...base,
      refusedSessionOptions: {},
      sessionCapabilities: () => ({ refusedSessionOptions: {} }),
    };
    const opts = buildSessionOptions(fullCap, available, {
      cwd: "/tmp/work",
      approvalPolicy: "auto",
    });
    expect(opts.approvals).toBeUndefined();
    expect(opts.userQuestions).toBe("host");
  });
});

describe("LoginFlowController", () => {
  test("drives auth_url + manual_code prompt and resolves logged_in", async () => {
    const base = scriptedRuntime({ id: "login-rt", turn: noopTurn });
    let capturedCode = "";

    const rt: Runtime = {
      ...base,
      login: async (_inst, interaction) => {
        interaction.onEvent({
          kind: "auth_url",
          url: "https://example.test/auth",
          instructions: "Open link and paste code",
        });
        capturedCode = await interaction.prompt({
          kind: "manual_code",
          message: "Paste callback code",
        });
        return {
          kind: "logged_in",
          account: { email: "dev@example.test" },
        };
      },
    };

    const controller = createLoginFlowController();
    const resultPromise = controller.start(rt, { kind: "available", via: "bundled" });

    // Wait a microtask for prompt() to suspend.
    await Promise.resolve();
    const awaiting = controller.getState();
    expect(awaiting.status).toBe("awaiting_input");
    expect(awaiting.events.length).toBe(1);
    expect(awaiting.pendingPrompt?.kind).toBe("manual_code");

    expect(controller.submitPrompt("secret-code-123")).toBe(true);
    const result = await resultPromise;
    expect(result.kind).toBe("logged_in");
    expect(capturedCode).toBe("secret-code-123");
    expect(controller.getState().status).toBe("completed");
  });
});

describe("HostController", () => {
  test("opens session, records voyage, delivers prompt, and resumes with replayed history", async () => {
    const dir = makeTempDir();
    const capturedResumeOptions: SessionOptions[] = [];

    const base = scriptedRuntime({
      id: "demo-rt",
      turn: (turn) => {
        turn.say(`Assistant reply to: ${turn.input}`);
      },
    });

    const rt: Runtime = {
      ...base,
      session: async (installation, options, context) => {
        if (options.resume !== undefined) {
          capturedResumeOptions.push(options);
        }
        return base.session(installation, options, context);
      },
    };

    const host = createHostController({
      catalog: createRuntimeCatalog([rt]),
      stateDir: dir,
    });

    try {
      const probes = await host.probeRuntimes();
      expect(probes.length).toBe(1);
      expect(probes[0]?.installation.kind).toBe("available");

      const record = await host.openNewSession({
        runtimeId: "demo-rt",
        cwd: dir,
        model: "demo-m1",
      });
      expect(host.getSnapshot().mode).toBe("live");
      expect(record.voyageFiles.length).toBe(1);

      const delivered = await host.deliverInput("Please say hello");
      expect(delivered.landed).not.toBe("rejected");

      // Wait briefly for scripted turn completion frame.
      await delay(40);
      expect(host.getSnapshot().activeRecord?.title).toBe("Please say hello");
      expect(host.getSnapshot().view.messages.filter((m) => m.kind === "turn").length).toBe(1);

      // Resume stored session and verify model was re-supplied and history was hydrated.
      const resumed = await host.resumeStoredSession({ storedId: record.id });
      const [resumeOpts] = capturedResumeOptions;
      expect(resumeOpts?.resume).toBe(record.nativeSessionId);
      expect(resumeOpts?.model).toBe("demo-m1");
      expect(resumed.voyageFiles.length).toBe(2);
      expect(host.getSnapshot().view.messages.filter((m) => m.kind === "turn").length).toBe(1);
    } finally {
      await host.dispose();
    }
  });

  test("falls back to readonly_replay with structured ResumeCwdError when resume fails", async () => {
    const dir = makeTempDir();
    const base = scriptedRuntime({
      id: "cwd-strict-rt",
      turn: (turn) => {
        turn.say(`Saved answer for: ${turn.input}`);
      },
    });

    const rt: Runtime = {
      ...base,
      session: async (installation, options, context) => {
        if (options.resume !== undefined) {
          const err = new Error("Session belongs to a different cwd");
          err.name = "ResumeCwdError";
          throw err;
        }
        return base.session(installation, options, context);
      },
    };

    const host = createHostController({
      catalog: createRuntimeCatalog([rt]),
      stateDir: dir,
    });

    try {
      const record = await host.openNewSession({
        runtimeId: "cwd-strict-rt",
        cwd: dir,
      });
      await host.deliverInput("First turn");
      await delay(40);

      await host.resumeStoredSession({ storedId: record.id, overrideCwd: "/tmp/other" });
      const snap = host.getSnapshot();
      expect(snap.mode).toBe("readonly_replay");
      expect(snap.error?.kind).toBe("resume_cwd_mismatch");
      expect(snap.error?.expectedCwd).toBe(dir);
      expect(snap.view.messages.filter((m) => m.kind === "turn").length).toBe(1);
    } finally {
      await host.dispose();
    }
  });
});
