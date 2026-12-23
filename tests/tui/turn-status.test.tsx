import { reduceSessionView } from "@botiverse/oar/observe";
import { SyntaxStyle } from "@opentui/core";
import { testRender, useRenderer } from "@opentui/solid";
import { createSignal } from "solid-js";
import { expect, test, vi } from "vitest";
import { createTranscriptStore, projectTranscript, reconcileTranscriptStore } from "../../src/projection/index.js";
import { TranscriptView } from "../../src/tui/components/transcript/index.js";
import { fold, frame, request } from "../projection/records.js";
import { theme } from "./transcript-fixtures.js";

test("the live indicator follows the active dock and stays hidden during replay", async () => {
  const [store, setStore] = createTranscriptStore();
  const [live, setLive] = createSignal(false);
  const pending = fold(
    request(1, { kind: "prompt", input: "inspect files" }),
    request(2, {
      kind: "native", type: "item/tool/requestUserInput",
      native: { questions: [{ id: "path", question: "Where?" }] },
    }),
    request(3, {
      kind: "native", type: "item/commandExecution/requestApproval", native: { command: "pwd" },
    }),
  );
  reconcileTranscriptStore(store, setStore, projectTranscript(pending));
  const ui = await testRender(
    () => <TranscriptView store={store} theme={theme} isStreaming={live()}
      syntaxStyle={SyntaxStyle.create(useRenderer().nativeScene)} />,
    { width: 48, height: 18 },
  );
  try {
    await ui.renderOnce();
    expect(ui.captureCharFrame()).not.toContain("Waiting for");
    setLive(true);
    await ui.renderOnce();
    expect(ui.captureCharFrame()).toContain("Waiting for approval");
    const question = reduceSessionView(pending, frame(4, { kind: "app_request_cancelled", requestId: "request-3" }));
    reconcileTranscriptStore(store, setStore, projectTranscript(question));
    await ui.renderOnce();
    expect(ui.captureCharFrame()).toContain("Waiting for your answer");
    setLive(false);
    await ui.renderOnce();
    expect(ui.captureCharFrame()).not.toContain("Waiting for");
  } finally {
    await ui.dispose();
  }
});

test("only the glyph animates at the transcript tail, through tool, text and abort", async () => {
  const [store, setStore] = createTranscriptStore();
  const ui = await testRender(
    () => <TranscriptView store={store} theme={theme} syntaxStyle={SyntaxStyle.create(useRenderer().nativeScene)} />,
    { width: 80, height: 26 },
  );
  let view = fold(
    request(1, { kind: "prompt", input: "first input" }),
    frame(2, { kind: "text_delta", text: "old reply" }, { kind: "turn_ended", outcome: { kind: "completed" } }),
    request(3, { kind: "prompt", input: "second input" }),
  );
  const render = async () => {
    reconcileTranscriptStore(store, setStore, projectTranscript(view, { runtimeId: "codex" }));
    await ui.renderOnce();
    return ui.captureCharFrame();
  };
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    const initial = await render();
    expect(initial).toMatch(/first input.*old reply.*second input\s+⠋ Waiting for model/su);
    vi.advanceTimersByTime(100);
    await ui.renderOnce();
    expect(ui.captureCharFrame()).toBe(initial.replace("⠋", "⠙"));
    view = reduceSessionView(view, frame(4, { kind: "reasoning", content: { kind: "redacted" } }));
    expect(await render()).toContain("⠙ Thinking");
    view = reduceSessionView(view, frame(5, {
      kind: "tool_call_started", tool: "commandExecution", callId: "run", input: "npm test",
    }));
    const command = await render();
    expect(command).toMatch(/second input.*Reasoning.*⠙ running npm test/su);
    view = reduceSessionView(view, frame(6, { kind: "tool_call_ended", callId: "run", result: "ok" },
      { kind: "text_delta", text: "partial reply" }));
    const reply = await render();
    expect(reply).toMatch(/partial reply\s+⠙ Responding/su);
    expect(reply).not.toContain("npm test");
    view = reduceSessionView(view, request(7, { kind: "abort" }));
    expect(await render()).toContain("⠙ Stopping turn");
    view = reduceSessionView(view, frame(8, { kind: "turn_ended", outcome: { kind: "aborted" } }));
    const stopped = await render();
    expect(stopped).toContain("Turn aborted");
    expect(stopped).not.toMatch(/⠙|Stopping turn|Idle/u);
    expect(vi.getTimerCount()).toBe(0);
    view = reduceSessionView(view, request(9, { kind: "prompt", input: "new input" }));
    expect(await render()).toMatch(/Turn aborted.*new input\s+⠋ Waiting for model/su);
    view = reduceSessionView(view, frame(10, { kind: "turn_ended", outcome: { kind: "completed" } }));
    expect(await render()).not.toContain("Waiting for model");
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
    await ui.dispose();
  }
});
