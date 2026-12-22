import { afterEach, describe, expect, test, vi } from "vitest";
import { parseCliArgs } from "../../src/index.js";
import {
  createExitLatch,
  createInterruptLatch,
  formatExitResumeNotice,
  formatResumeCommand,
  type DestroyableHandle,
  type ExitLatchRenderer,
} from "../../src/tui/primitives/index.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("parseCliArgs", () => {
  test("parses all supported flags", () => {
    const parsed = parseCliArgs(
      [
        "--runtime",
        "demo",
        "--cwd",
        "/tmp/work",
        "--resume",
        "sess-1",
        "--model",
        "m-1",
        "--effort",
        "high",
        "--approvals",
        "auto",
      ],
      "/default",
    );
    expect(parsed).toEqual({
      version: false,
      help: false,
      cwd: "/tmp/work",
      runtimeId: "demo",
      resumeId: "sess-1",
      model: "m-1",
      effort: "high",
      approvals: "auto",
    });
  });

  test("rejects invalid --approvals and unknown flags", () => {
    expect(() => parseCliArgs(["--approvals", "never"])).toThrow(/Invalid --approvals/u);
    expect(() => parseCliArgs(["--unknown-flag"])).toThrow(/Unknown option/u);
    expect(() => parseCliArgs(["--runtime"])).toThrow(/Missing value/u);
  });
});

describe("createInterruptLatch", () => {
  test("requires two Escape presses within window while busy and disarms on timeout", () => {
    vi.useFakeTimers();
    let busy = false;
    let aborts = 0;
    const armedStates: boolean[] = [];

    const latch = createInterruptLatch({
      windowMs: 1000,
      isBusy: () => busy,
      onArmedChange: (armed) => {
        armedStates.push(armed);
      },
      onAbort: () => {
        aborts += 1;
      },
    });

    expect(latch.pressEscape()).toBe("ignored");
    expect(aborts).toBe(0);

    busy = true;
    expect(latch.pressEscape()).toBe("armed");
    expect(latch.isArmed()).toBe(true);
    expect(aborts).toBe(0);

    vi.advanceTimersByTime(1000);
    expect(latch.isArmed()).toBe(false);
    expect(aborts).toBe(0);

    expect(latch.pressEscape()).toBe("armed");
    expect(latch.pressEscape()).toBe("aborted");
    expect(aborts).toBe(1);
    expect(latch.isArmed()).toBe(false);
    expect(armedStates).toEqual([true, false, true, false]);

    latch.dispose();
  });
});

describe("createExitLatch", () => {
  test("executes shutdown steps in strict order and is idempotent under concurrent triggers", async () => {
    const order: string[] = [];
    let destroyed = false;

    const fakeStyle: DestroyableHandle = {
      destroy: () => {
        order.push("syntaxStyle.destroy");
      },
    };
    const closedPromise = (async (): Promise<void> => {
      await Promise.resolve();
      order.push("renderer.closed");
    })();
    const fakeRenderer: ExitLatchRenderer = {
      get isDestroyed() {
        return destroyed;
      },
      destroy: () => {
        destroyed = true;
        order.push("renderer.destroy");
      },
      closed: closedPromise,
    };

    const latch = createExitLatch({
      renderer: fakeRenderer,
      getSyntaxStyle: () => fakeStyle,
      disposeClipboard: () => {
        order.push("clipboard.dispose");
      },
      disposeHost: async (reason) => {
        await Promise.resolve();
        order.push(`host.dispose:${reason}`);
      },
      onExitComplete: (reason) => {
        order.push(`complete:${reason}`);
      },
    });

    await Promise.all([latch.trigger("ctrl_d"), latch.trigger("SIGINT")]);
    expect(latch.isExiting()).toBe(true);
    expect(order).toEqual([
      "syntaxStyle.destroy",
      "renderer.destroy",
      "renderer.closed",
      "clipboard.dispose",
      "host.dispose:ctrl_d",
      "complete:ctrl_d",
    ]);
  });

  test("formatExitResumeNotice emits resume command only for /quit and ctrl+d with an active session", () => {
    expect(formatResumeCommand("sess-42")).toBe("oar-tui --resume sess-42");
    expect(formatExitResumeNotice("user_quit", "sess-42")).toContain("oar-tui --resume sess-42");
    expect(formatExitResumeNotice("ctrl_d", "sess-42")).toContain("oar-tui --resume sess-42");
    expect(formatExitResumeNotice("SIGTERM", "sess-42")).toBeNull();
    expect(formatExitResumeNotice("ctrl_d", null)).toBeNull();
    expect(formatExitResumeNotice("user_quit", undefined)).toBeNull();
  });
});
