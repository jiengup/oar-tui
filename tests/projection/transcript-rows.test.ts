import { describe, expect, test } from "vitest";
import { failureText, noticeText, reduceSessionView } from "@botiverse/oar/observe";
import {
  emptyProjectedTranscript,
  projectTranscript,
  type ProjectedTranscript,
} from "../../src/projection/index.js";
import { fold, frame, request } from "./records.js";

function items(projection: ProjectedTranscript) {
  const { rows, itemsByKey } = projection;
  expect(Object.keys(itemsByKey)).toEqual(rows.map((row) => row.key));
  return rows.map((row) => itemsByKey[row.key]);
}

describe("projectTranscript", () => {
  test("keeps inputs, repeated message ids, folded reasoning and a failed turn in order", () => {
    expect(projectTranscript(fold())).toEqual(emptyProjectedTranscript());
    const view = fold(
      request(1, { kind: "prompt", input: "first" }),
      frame(
        2,
        { kind: "reasoning", content: { kind: "text", text: "plan" } },
        { kind: "reasoning", content: { kind: "redacted" } },
        { kind: "text_delta", text: "hello", messageId: "same" },
        { kind: "turn_ended", outcome: { kind: "completed" } },
      ),
      request(3, { kind: "prompt", input: "second" }),
      frame(
        4,
        { kind: "text_delta", text: "again", messageId: "same" },
        {
          kind: "turn_ended",
          outcome: { kind: "failed", failure: "auth", credential: "missing", reason: "sign in" },
        },
      ),
    );
    const projected = projectTranscript(view, { runtimeId: "codex" });
    expect(items(projected)).toMatchObject([
      { kind: "user", input: { input: "first" } },
      {
        kind: "reasoning",
        collapsed: true,
        parts: [{ content: { text: "plan" } }, { content: { kind: "redacted" } }],
      },
      { kind: "assistant_text", text: "hello" },
      { kind: "user", input: { input: "second" } },
      { kind: "assistant_text", text: "again" },
      { kind: "notice", tone: "danger", reason: "sign in" },
    ]);
    expect(projected.notices[0]?.text).toBe(failureText("auth", "codex", "missing"));
    expect(projected.status.kind).toBe("idle");
  });

  test("bounds compact groups at shell and diff calls, including partial arguments", () => {
    const view = fold(
      frame(
        1,
        { kind: "turn_active" },
        { kind: "tool_call_started", tool: "read_file", callId: "a" },
        { kind: "tool_call_ended", callId: "a", result: "failed" },
        { kind: "reasoning", content: { kind: "empty" } },
        { kind: "tool_call_started", tool: "read_file", callId: "b" },
        { kind: "tool_call_started", tool: "run_command", callId: "c" },
        { kind: "tool_call_input_delta", callId: "c", delta: '{"CommandLine":"pwd"}' },
        { kind: "tool_call_started", tool: "edit_file", callId: "d" },
        {
          kind: "tool_call_ended",
          callId: "d",
          result: "ok",
          fileChanges: [{ path: "a.ts", kind: "modified" }],
        },
        { kind: "tool_call_started", tool: "unknown", callId: "e" },
      ),
    );
    const grouped = items(projectTranscript(view, { runtimeId: "antigravity" }));
    expect(grouped).toMatchObject([
      {
        kind: "tool_group",
        summary: "Read 2 files",
        failed: 1,
        runningCallId: "b",
        parts: [{ part: { callId: "a" } }, { kind: "reasoning" }, { part: { callId: "b" } }],
      },
      { kind: "tool_block", tool: { action: { kind: "run_command" }, part: { inputPartial: true } } },
      {
        kind: "tool_block",
        tool: { action: { kind: "edit_file" }, part: { fileChanges: [{ path: "a.ts" }] } },
      },
      { kind: "tool_group", failed: 0, runningCallId: "e" },
    ]);
    const [, block] = grouped;
    expect(block?.kind === "tool_block" && block.tool.action.command).toBeUndefined();
  });

  test("preserves sliced activity, recurring child lanes and both notice positions", () => {
    const child = { agentPath: ["a:b", "c"] };
    const view = fold(
      frame(1, { kind: "text_delta", text: "outside" }),
      { ...frame(2, { kind: "text_delta", text: "child" }), ...child },
      { ...frame(3, { kind: "text_delta", text: "other" }), sessionId: "second" },
      { ...frame(4, { kind: "turn_ended", outcome: { kind: "aborted" } }), ...child },
      {
        kind: "response",
        seq: 5,
        receivedAt: 5,
        agentPath: [],
        sessionId: "root",
        requestId: "exit",
        body: { kind: "exited", code: 1 },
      },
    );
    expect(view.messages[0]?.kind).toBe("activity");
    const projected = projectTranscript(view);
    expect(items(projected)).toMatchObject([
      { kind: "assistant_text", text: "outside" },
      { kind: "subagent", ...child },
      { kind: "assistant_text", text: "child", subagentKey: projected.rows[1]?.key },
      { kind: "subagent", sessionId: "second" },
      { kind: "assistant_text", text: "other", subagentKey: projected.rows[3]?.key },
      { kind: "subagent", ...child },
      { kind: "notice", tone: "warning" },
      { kind: "notice", tone: "danger", text: noticeText({ cause: "exited", code: 1 }) },
    ]);
    expect(projected.notices).toHaveLength(2);
  });

  test("separates pending prompts, preserves unknown requests and removes cancelled ones", () => {
    const view = fold(
      request(1, {
        kind: "native",
        type: "item/commandExecution/requestApproval",
        native: { command: "pwd" },
      }),
      request(2, {
        kind: "native",
        type: "item/tool/requestUserInput",
        native: { questions: [{ id: "a", question: "Where?" }] },
      }),
      request(3, { kind: "native", type: "custom", native: {} }),
    );
    const projected = projectTranscript(view);
    expect(projected.pendingApprovals).toMatchObject([
      { requestId: "request-1", prompt: { action: { title: "pwd" } } },
    ]);
    expect(projected.pendingQuestions).toMatchObject([
      { requestId: "request-2", prompt: { questions: [{ question: "Where?" }] } },
    ]);
    expect(items(projected).at(-1)).toMatchObject({ kind: "app_request", text: "custom" });
    const next = reduceSessionView(
      view,
      frame(4, { kind: "app_request_cancelled", requestId: "request-1" }),
    );
    expect(projectTranscript(next).pendingApprovals).toEqual([]);
    expect(items(projectTranscript(next))[0]).toMatchObject({ cancelled: true, answered: false });
  });

  test("keeps queued inputs separate and prefers live task state over replay", () => {
    const task = frame(1, { kind: "task_started", taskId: "job", taskType: "agent" });
    const view = fold(
      task,
      request(2, { kind: "prompt", input: "later", inputId: "queued" }),
      frame(3, { kind: "input_queued", inputId: "queued" }, { kind: "turn_active", inputId: "other" }),
    );
    const projected = projectTranscript(view, { records: [task] });
    expect(projected.tasks).toMatchObject([{ taskId: "job", status: "running" }]);
    expect(projected.pendingInputs).toMatchObject([{ input: "later" }]);
    expect(projected.rows).toHaveLength(0);
    const tasks = new Map(projected.tasks.map((entry) => [entry.taskId, entry]));
    expect(projectTranscript(view, { runtimeId: null, tasks })).toEqual(projected);
    expect(projectTranscript(view, { tasks: new Map(), records: [task] }).tasks).toEqual([]);
  });
});
