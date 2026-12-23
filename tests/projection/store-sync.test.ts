import { createComputed, createRoot, mapArray, onCleanup } from "solid-js";
import { reduceSessionView } from "@botiverse/oar/observe";
import { expect, test, vi } from "vitest";
import {
  createTranscriptStore,
  emptyProjectedTranscript,
  projectTranscript,
  reconcileTranscriptStore,
} from "../../src/projection/index.js";
import { fold, frame, request } from "./records.js";

test("100 named deltas do not remount a Solid list or notify its other rows", () => {
  const [store, setStore] = createTranscriptStore();
  let view = fold(
    request(1, { kind: "prompt", input: "hello" }),
    frame(
      2,
      { kind: "text_delta", messageId: "a", text: "start" },
      { kind: "text_delta", messageId: "b", text: "other" },
    ),
  );
  const original = projectTranscript(view);
  reconcileTranscriptStore(store, setStore, original);
  const { rows } = store;
  const [, active, sibling] = rows;
  if (active === undefined || sibling === undefined) {
    throw new Error("Expected two text rows");
  }
  const item = store.itemsByKey[active.key];
  let mounts = 0;
  let cleanups = 0;
  let changes = 0;
  let siblingReads = 0;
  const texts: string[] = [];
  const dispose = createRoot((stop) => {
    const list = mapArray(
      () => store.rows,
      (row) => {
        mounts += 1;
        onCleanup(() => {
          cleanups += 1;
        });
        return row.key;
      },
    );
    createComputed(() => {
      list();
    });
    createComputed(() => {
      const other = store.itemsByKey[sibling.key];
      if (other?.kind === "assistant_text" && other.text === "other") {
        siblingReads += 1;
      }
    });
    createComputed(() => {
      const current = store.itemsByKey[active.key];
      if (current?.kind === "assistant_text") {
        texts.push(current.text);
      }
    });
    return stop;
  });
  for (let seq = 3; seq < 103; seq += 1) {
    view = reduceSessionView(view, frame(seq, { kind: "text_delta", messageId: "a", text: "." }));
    reconcileTranscriptStore(store, setStore, projectTranscript(view));
    if (store.rows !== rows) {
      changes += 1;
    }
  }
  expect(changes).toBe(0);
  expect(mounts).toBe(3);
  expect(cleanups).toBe(0);
  expect(store.rows[1]).toBe(active);
  expect(store.itemsByKey[active.key]).toBe(item);
  expect(siblingReads).toBe(1);
  expect(texts).toHaveLength(101);
  expect(texts.at(-1)).toBe(`start${".".repeat(100)}`);
  expect(original.itemsByKey[active.key]).toMatchObject({ text: "start" });
  expect(store).toEqual(projectTranscript(view));
  dispose();
});

test("updates tool previews in place and accepts a late result in a sealed turn", () => {
  const [store, setStore] = createTranscriptStore();
  const context = { runtimeId: "codex" };
  let view = fold(
    frame(
      1,
      { kind: "turn_active" },
      { kind: "tool_call_started", tool: "commandExecution", input: "pwd", callId: "call" },
    ),
  );
  const checkpoint = view;
  reconcileTranscriptStore(store, setStore, projectTranscript(view, context));
  const { rows } = store;
  const [row] = rows;
  if (row === undefined) {
    throw new Error("Expected command row");
  }
  const item = store.itemsByKey[row.key];
  expect(store.status).toMatchObject({ label: "running", command: "pwd" });
  expect(item).toMatchObject({ kind: "tool_block", tool: { action: { command: "pwd" } } });
  for (let seq = 2; seq < 102; seq += 1) {
    view = reduceSessionView(
      view,
      frame(seq, { kind: "tool_call_progress", callId: "call", outputDelta: "." }),
    );
    reconcileTranscriptStore(store, setStore, projectTranscript(view, context));
    expect(store.rows).toBe(rows);
    expect(store.rows[0]).toBe(row);
    expect(store.itemsByKey[row.key]).toBe(item);
  }
  expect(item).toMatchObject({ tool: { output: ".".repeat(100) } });
  view = reduceSessionView(view, frame(102, { kind: "turn_ended", outcome: { kind: "completed" } }));
  view = reduceSessionView(view, request(103, { kind: "prompt", input: "next" }));
  reconcileTranscriptStore(store, setStore, projectTranscript(view, context));
  expect(item).toMatchObject({ tool: { part: { result: "ended" } } });
  view = reduceSessionView(
    view,
    frame(104, {
      kind: "tool_call_ended",
      callId: "call",
      result: "ok",
      exitCode: 0,
      content: [
        { type: "text", text: "first" },
        { type: "text", text: "second" },
      ],
    }),
  );
  reconcileTranscriptStore(store, setStore, projectTranscript(view, context));
  expect(store.rows[0]).toBe(row);
  expect(item).toMatchObject({ tool: { output: "first\nsecond", part: { result: "ok", exitCode: 0 } } });
  expect(store).toEqual(projectTranscript(view, context));
  expect(projectTranscript(checkpoint, context).itemsByKey[row.key]).toMatchObject({
    tool: { output: undefined, part: { result: "running" } },
  });
});

test("reconciles reordered, removed and reset rows with the associated panels", () => {
  const [store, setStore] = createTranscriptStore();
  const view = fold(
    request(1, { kind: "prompt", input: "hey" }),
    frame(2, { kind: "text_delta", text: "response" }),
    request(3, {
      kind: "native",
      type: "item/commandExecution/requestApproval",
      native: { command: "pwd" },
    }),
  );
  reconcileTranscriptStore(store, setStore, projectTranscript(view));
  const [user, answer] = store.rows;
  expect(store.pendingApprovals).toHaveLength(1);
  const reordered = projectTranscript({ ...view, messages: view.messages.toReversed() });
  reconcileTranscriptStore(store, setStore, reordered);
  expect(store.rows[0]).toBe(answer);
  expect(store.rows.at(-1)).toBe(user);
  const reduced = projectTranscript({ ...view, messages: view.messages.slice(1) });
  reconcileTranscriptStore(store, setStore, reduced);
  expect(store).toEqual(reduced);
  reconcileTranscriptStore(store, setStore, emptyProjectedTranscript());
  expect(store).toEqual(emptyProjectedTranscript());
});

test("a progress event in a compact group touches just the group and status", () => {
  const [store, setStore] = createTranscriptStore();
  const context = { runtimeId: "antigravity" };
  const first = fold(
    request(1, { kind: "prompt", input: "read" }),
    frame(2, { kind: "tool_call_started", callId: "r", tool: "read_file" }),
    frame(3, { kind: "text_delta", text: "working" }),
  );
  reconcileTranscriptStore(store, setStore, projectTranscript(first, context));
  const [, group] = store.rows;
  if (group === undefined) {
    throw new Error("Expected compact tool group");
  }
  const item = store.itemsByKey[group.key];
  const actions = { setStore };
  const update = vi.spyOn(actions, "setStore");
  const next = reduceSessionView(
    first,
    frame(4, {
      kind: "tool_call_progress",
      callId: "r",
      output: "preview",
    }),
  );
  reconcileTranscriptStore(store, actions.setStore, projectTranscript(next, context));
  expect(item).toMatchObject({ kind: "tool_group", parts: [{ output: "preview" }] });
  expect(update).toHaveBeenCalledTimes(2);
  expect(update.mock.calls.map((call) => call[0])).toEqual(["itemsByKey", "status"]);
  update.mockClear();
  reconcileTranscriptStore(store, actions.setStore, projectTranscript(next, context));
  expect(update).not.toHaveBeenCalled();
});
