import { reduceSessionView } from "@botiverse/oar/observe";
import {
  DiffRenderable,
  MarkdownRenderable,
  SyntaxStyle,
  type ScrollBoxRenderable,
} from "@opentui/core";
import { testRender, useRenderer } from "@opentui/solid";
import { expect, test, vi } from "vitest";
import {
  createTranscriptStore,
  emptyProjectedTranscript,
  projectTranscript,
  reconcileTranscriptStore,
  type ProjectedTranscript,
  type TranscriptItem,
} from "../../src/projection/index.js";
import { TranscriptView } from "../../src/tui/components/transcript/index.js";
import { fold, frame, request } from "../projection/records.js";
import { descendants, theme } from "./transcript-fixtures.js";

function snapshot(...items: TranscriptItem[]): ProjectedTranscript {
  const entries = items.map((item, index) => ({ key: String(index), item }));
  return {
    ...emptyProjectedTranscript(),
    rows: entries.map(({ key, item }) => ({ key, kind: item.kind })),
    itemsByKey: Object.fromEntries(entries.map(({ key, item }) => [key, item])),
  };
}

async function mount(initial: ProjectedTranscript, height = 20) {
  const [store, setStore] = createTranscriptStore();
  const update = (next: ProjectedTranscript): void => {
    reconcileTranscriptStore(store, setStore, next);
  };
  update(initial);
  const refs: ScrollBoxRenderable[] = [];
  const stop = vi.fn<(id: string) => void>();
  const setup = await testRender(
    () => {
      const syntaxStyle = SyntaxStyle.create(useRenderer().nativeScene);
      return (
        <TranscriptView
          store={store}
          theme={theme}
          syntaxStyle={syntaxStyle}
          isStreaming={true}
          emptyHint="Begin here"
          onStopTask={stop}
          scrollboxRef={(el) => {
            refs.push(el);
          }}
        />
      );
    },
    { width: 125, height },
  );
  await setup.renderOnce();
  const [scroll] = refs;
  if (scroll === undefined) {
    throw new Error("Missing transcript scrollbox");
  }
  const locate = (label: string): { x: number; y: number } => {
    const lines = setup.captureCharFrame().split("\n");
    const y = lines.findIndex((line) => line.includes(label));
    const x = lines[y]?.indexOf(label);
    if (x === undefined || x < 0) {
      throw new Error(`Missing ${label} in ${setup.captureCharFrame()}`);
    }
    return { x, y };
  };
  const click = async (label: string): Promise<void> => {
    const { x, y } = locate(label);
    await setup.mockMouse.pressDown(x, y);
    await setup.mockMouse.release(x, y);
    await setup.renderOnce();
  };
  return { ...setup, update, scroll, stop, locate, click };
}

test("100 deltas keep the adopted turn indicator, both content rows and markdown mounted", async () => {
  const context = { runtimeId: "codex" };
  let view = fold(
    frame(
      1,
      { kind: "turn_active" },
      { kind: "text_delta", text: "answer", messageId: "a" },
      { kind: "tool_call_started", callId: "b", tool: "commandExecution", input: "pwd" },
    ),
  );
  const ui = await mount(projectTranscript(view, context));
  try {
    const rows = new Set(ui.scroll.getChildren());
    const mounted = (): MarkdownRenderable[] =>
      descendants(ui.scroll).filter((node) => node instanceof MarkdownRenderable);
    const markdown = new Set(mounted());
    expect(markdown.size).toBe(1);
    expect(ui.captureCharFrame()).toContain("Running command · pwd");
    expect(rows.size).toBe(3);
    for (let seq = 2; seq <= 101; seq += 1) {
      view = reduceSessionView(
        view,
        frame(
          seq,
          { kind: "text_delta", text: "x", messageId: "a" },
          { kind: "tool_call_progress", callId: "b", outputDelta: "y" },
        ),
      );
      ui.update(projectTranscript(view, context));
      for (const node of ui.scroll.getChildren()) {
        rows.add(node);
      }
      for (const node of mounted()) {
        markdown.add(node);
      }
      // oxlint-disable-next-line no-await-in-loop -- Each delta must reach its own native frame.
      await ui.renderOnce();
    }
    expect(rows.size).toBe(3);
    expect(markdown.size).toBe(1);
    expect(ui.captureCharFrame()).toContain(`answer${"x".repeat(100)}`);
    expect(ui.captureCharFrame()).toContain("$ pwd");
    expect(ui.captureCharFrame()).toContain("y".repeat(100));
  } finally {
    await ui.dispose();
  }
});

const lines = (length: number) =>
  snapshot({
    kind: "assistant_text",
    text: Array.from({ length }, (_, i) => `line ${i}`).join("\n\n"),
  });

test("follows the bottom, preserves manual scrollback, and reattaches", async () => {
  const ui = await mount(lines(15), 7);
  try {
    expect(ui.captureCharFrame()).toContain("line 14");
    ui.update(lines(20));
    await ui.renderOnce();
    expect(ui.captureCharFrame()).toContain("line 19");
    ui.scroll.scrollBy(-8);
    await ui.renderOnce();
    const before = ui.scroll.scrollTop;
    ui.update(lines(25));
    await ui.renderOnce();
    expect(ui.scroll.scrollTop).toBe(before);
    expect(ui.captureCharFrame()).not.toContain("line 24");
    ui.scroll.scrollTo(ui.scroll.scrollHeight);
    await ui.renderOnce();
    ui.update(lines(30));
    await ui.renderOnce();
    expect(ui.captureCharFrame()).toContain("line 29");
  } finally {
    await ui.dispose();
  }
});

test("both disclosure headers protect selections and toggle on a click", async () => {
  const view = fold(
    request(1, { kind: "prompt", input: "select this prompt" }),
    frame(
      2,
      { kind: "reasoning", content: { kind: "text", text: "Plan\nHidden detail" } },
      { kind: "text_delta", text: "Checking files" },
      { kind: "tool_call_started", tool: "read_file", callId: "a" },
      { kind: "tool_call_ended", callId: "a", result: "failed" },
      { kind: "tool_call_started", tool: "read_file", callId: "b" },
      { kind: "tool_call_progress", callId: "b", output: "File contents" },
    ),
  );
  const ui = await mount(projectTranscript(view, { runtimeId: "antigravity" }));
  try {
    expect(ui.captureCharFrame()).toContain("Read 2 files · running · 1 failed");
    const toggle = async (header: string, detail: string) => {
      expect(ui.captureCharFrame()).not.toContain(detail);
      await ui.click(header);
      expect(ui.captureCharFrame()).toContain(detail);
      const { x, y } = ui.locate("select this");
      await ui.mockMouse.drag(x, y, x + 6, y, 0, { delayMs: 0 });
      await ui.renderOnce();
      expect(ui.renderer.getSelection()?.getSelectedText()).toContain("select");
      await ui.click(header);
      expect(ui.captureCharFrame()).toContain(detail);
      ui.renderer.clearSelection();
      await ui.click(header);
      expect(ui.captureCharFrame()).not.toContain(detail);
    };
    await toggle("Reasoning", "Hidden detail");
    await toggle("Read 2 files", "File contents");
  } finally {
    await ui.dispose();
  }
});

test("renders each file in a separate native diff and preserves command status", async () => {
  const hunk = "@@ -1 +1 @@\n-old\n+new";
  const diff = ["one.ts", "two.ts"]
    .map(
      (path) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${hunk}-${path}\n`,
    )
    .join("");
  const view = fold(
    frame(
      1,
      { kind: "tool_call_started", callId: "a", tool: "commandExecution", input: "git diff" },
      {
        kind: "tool_call_ended",
        callId: "a",
        result: "ok",
        exitCode: 0,
        content: [{ type: "text", text: `before patch\n${diff}after patch` }],
      },
      {
        kind: "tool_call_started",
        callId: "b",
        tool: "fileChange",
        input: JSON.stringify([{ path: "three.ts", diff: `${hunk}-three.ts\n` }]),
      },
    ),
  );
  const ui = await mount(projectTranscript(view, { runtimeId: "codex" }), 30);
  try {
    const diffs = descendants(ui.scroll).filter((node) => node instanceof DiffRenderable);
    expect(diffs).toHaveLength(3);
    expect(ui.captureCharFrame()).toContain("exit 0");
    expect(ui.captureCharFrame()).toContain("before patch");
    expect(ui.captureCharFrame()).toContain("after patch");
    for (const name of ["one", "two", "three"]) {
      expect(ui.captureCharFrame()).toContain(`new-${name}.ts`);
    }
  } finally {
    await ui.dispose();
  }
});

test("empty hint, delivery, request, notice and a stoppable child section", async () => {
  const ui = await mount(emptyProjectedTranscript());
  try {
    expect(ui.captureCharFrame()).toContain("Begin here");
    const content = snapshot(
      {
        kind: "user",
        input: {
          id: "a",
          input: "Question",
          state: "pending",
          observations: [],
          attempts: [
            {
              request: request(1, { kind: "queue", input: "Question" }),
              streamId: "s",
              state: "pending",
            },
          ],
        },
      },
      { kind: "notice", tone: "danger", text: "Failed", reason: "Offline" },
      { kind: "app_request", requestId: "r", text: "Allow?", answered: false, cancelled: false },
      { kind: "subagent", sessionId: "child", agentPath: ["team", "review"] },
      { kind: "assistant_text", text: "Child answer", subagentKey: "3" },
    );
    const tasks: ProjectedTranscript["tasks"] = ["other", "child"].map((childSessionId) => ({
      taskType: "agent",
      status: "running",
      sessionId: "root",
      agentPath: [],
      taskId: `stop-${childSessionId}`,
      childSessionId,
    }));
    ui.update({ ...content, tasks });
    await ui.renderOnce();
    const result = ui.captureCharFrame();
    expect(result).not.toContain("Begin here");
    expect(result).not.toContain("┌");
    expect(result).toContain("┃ You · queued");
    expect(result).toContain("Question");
    expect(result).toContain("Failed · Offline");
    expect(result).toContain("Pending · Allow?");
    expect(result).toContain("team / review");
    expect(result).toContain("│  Child answer");
    await ui.click("[Stop]");
    expect(ui.stop).toHaveBeenCalledExactlyOnceWith("stop-child");
    const [sibling, child] = tasks;
    if (sibling === undefined || child === undefined) {
      throw new Error("Expected both tasks");
    }
    ui.update({ ...content, tasks: [sibling, { ...child, status: "completed" }] });
    await ui.renderOnce();
    expect(ui.captureCharFrame()).not.toContain("[Stop]");
  } finally {
    await ui.dispose();
  }
});
