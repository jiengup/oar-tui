import { reduceSessionView } from "@botiverse/oar/observe";
import { expect, test } from "vitest";
import { projectTranscript } from "../../src/projection/index.js";
import { fold, frame, request } from "./records.js";

test("shows root tool details only after arguments are complete, including parallel calls", () => {
  const context = { runtimeId: "antigravity" };
  const view = fold(
    request(1, { kind: "prompt", input: "inspect" }),
    frame(2, { kind: "tool_call_started", callId: "a", tool: "read_file", input: '{"path":"main.ts"}' }),
    frame(3, { kind: "tool_call_started", callId: "b", tool: "run_command" },
      { kind: "tool_call_input_delta", callId: "b", delta: '{"CommandLine":"partial' }),
  );
  const writing = projectTranscript(view, context);
  expect(writing.status.afterKey).toBe(writing.rows[0]?.key);
  expect(writing.status.detail).toBe("2 active · run_command");
  expect(writing.status.label).toMatch(/Preparing/u);
  const running = reduceSessionView(view, frame(4, {
    kind: "tool_call_input", callId: "b", input: '{"CommandLine":"npm test"}',
  }));
  const withChild = reduceSessionView(running, {
    ...frame(5, { kind: "tool_call_started", callId: "b", tool: "run_command", input: '{"CommandLine":"wrong"}' }),
    agentPath: ["worker"],
  });
  expect(projectTranscript(withChild, context).status).toMatchObject({
    label: "Running command", detail: "2 active · npm test",
  });
  const remaining = reduceSessionView(withChild, frame(6, { kind: "tool_call_ended", callId: "b", result: "ok" }));
  expect(projectTranscript(remaining, context).status).toMatchObject({ label: "Reading file", detail: "main.ts" });
});

test("a rejected interrupt restores the active phase and silence warnings stay with their own turn", () => {
  const pending = fold(
    request(1, { kind: "prompt", input: "prompt" }),
    frame(2, { kind: "reasoning", content: { kind: "empty" } }),
    request(3, { kind: "abort" }),
  );
  expect(projectTranscript(pending).status.label).toBe("Stopping turn");
  const refused = reduceSessionView(pending, {
    kind: "response", requestId: "request-3", seq: 4, receivedAt: 4, sessionId: "root", agentPath: [],
    body: { kind: "rejected", code: "runtime_refused", reason: "still running" },
  });
  const stall = { sinceSeq: 1, silentForMs: 12_000, lastRecordKind: "response" };
  expect(projectTranscript(refused, { stall }).status).toMatchObject({
    label: "Thinking", stall: "Silent 12s (last: response)",
  });
  const ended = reduceSessionView(refused, frame(5, { kind: "turn_ended", outcome: { kind: "completed" } }));
  const next = reduceSessionView(ended, frame(6, { kind: "turn_active" }));
  const projected = projectTranscript(next, { stall });
  expect(projected.status.afterKey).toBeUndefined();
  expect(projected.status.stall).toBeUndefined();
  expect(projected.notices.map((notice) => notice.text)).not.toContain("Turn aborted");
});
