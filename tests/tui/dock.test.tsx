import type { ConversationInput } from "@botiverse/oar/observe";
import { testRender, useRenderer } from "@opentui/solid";
import { onCleanup, type JSX } from "solid-js";
import { describe, expect, test } from "vitest";
import { QueuedPromptDock } from "../../src/tui/components/dock/queued-dock.js";
import { createThemeSyntaxStyle, DARK_THEME, ThemeProvider } from "../../src/tui/theme.js";

const samplePending: readonly ConversationInput[] = [
  {
    id: "in-1",
    inputId: "in-1",
    input: "Follow-up task while busy",
    state: "pending",
    attempts: [],
    turn: { state: "queued", seq: 2, streamId: "open-0" },
    observations: [],
  },
];

function DockHarness(props: { readonly canWithdraw: boolean }): JSX.Element {
  const renderer = useRenderer();
  const style = createThemeSyntaxStyle(DARK_THEME, renderer);
  onCleanup(() => {
    style.destroy();
  });
  return (
    <ThemeProvider value={{ palette: () => DARK_THEME, syntaxStyle: () => style }}>
      <QueuedPromptDock pendingInputs={samplePending} canWithdraw={props.canWithdraw} />
    </ThemeProvider>
  );
}

describe("QueuedPromptDock", () => {
  test("renders Edit and Withdraw actions when canWithdraw is true", async () => {
    const setup = await testRender(() => <DockHarness canWithdraw={true} />, {
      width: 80,
      height: 10,
    });

    try {
      await setup.renderOnce();
      const frame = setup.captureCharFrame();
      expect(frame).toContain("Pending inputs (1)");
      expect(frame).toContain("[queued] Follow-up task while busy");
      expect(frame).toContain("[Edit]");
      expect(frame).toContain("[Withdraw]");
    } finally {
      setup.renderer.destroy();
    }
  });

  test("omits withdraw actions and shows native queue label when canWithdraw is false", async () => {
    const setup = await testRender(() => <DockHarness canWithdraw={false} />, {
      width: 80,
      height: 10,
    });

    try {
      await setup.renderOnce();
      const frame = setup.captureCharFrame();
      expect(frame).toContain("native queue");
      expect(frame).not.toContain("[Withdraw]");
    } finally {
      setup.renderer.destroy();
    }
  });
});
