import { useRenderer, type JSX } from "@opentui/solid";
import { For, Show, createMemo, createSignal } from "solid-js";
import type { TranscriptItem, TranscriptStore } from "../../../projection/index.js";
import { ToolCard } from "./tool.js";
import { TurnIndicator } from "./turn-indicator.js";
import type { Item, TranscriptViewProps } from "./types.js";

// The live indicator owns root tool activity. Keep failures, nested tasks
// and any reasoning grouped with a tool accessible in the transcript.
function visibleItem(item: TranscriptItem | undefined, live: boolean): TranscriptItem | undefined {
  if (item === undefined || item.subagentKey !== undefined) { return item; }
  if (item.kind === "tool_block") {
    const { result } = item.tool.part;
    return result === "failed" || (!live && result === "running") ? item : undefined;
  }
  if (item.kind === "tool_group" && item.failed === 0 && (live || item.runningCallId === undefined)) {
    return item.parts.some((part) => part.kind === "reasoning") ? item : undefined;
  }
  return item;
}

export function TranscriptView(props: TranscriptViewProps): JSX.Element {
  const active = (): boolean => props.isStreaming !== false && props.store.status.kind === "running";
  return (
    <scrollbox
      ref={(el) => props.scrollboxRef?.(el)}
      flexGrow={1}
      minHeight={0}
      stickyScroll={true}
      stickyStart="bottom"
      contentOptions={{ layoutMode: "list" }}
    >
      <For
        each={props.store.rows}
        fallback={<Show when={!active()}><text fg={props.theme.muted}>{props.emptyHint ?? ""}</text></Show>}
      >
        {(row) => (
          <Show keyed when={visibleItem(props.store.itemsByKey[row.key], active())}>
            {(item) => (
              <box
                flexShrink={0}
                marginBottom={1}
                paddingLeft={item.subagentKey === undefined ? 0 : 2}
                borderColor={props.theme.subagentBorder}
                border={item.subagentKey === undefined ? [] : ["left"]}
              >
                {renderItem(item, props)}
              </box>
            )}
          </Show>
        )}
      </For>
      <Show when={active()}>
        <TurnIndicator view={props} />
      </Show>
    </scrollbox>
  );
}

// Non-selectable headers see the previous selection on press. OpenTUI can
// clear it before release, so check both ends of the gesture.
function Action(props: {
  readonly label: string;
  readonly color: string;
  readonly run: () => void;
}): JSX.Element {
  const renderer = useRenderer();
  const selected = (): boolean => (renderer.getSelection()?.getSelectedText().length ?? 0) > 0;
  let pressed = false;
  return (
    <text
      fg={props.color}
      selectable={false}
      wrapMode="none"
      height={1}
      onMouseDown={(event) => {
        pressed = event.button === 0 && !selected();
      }}
      onMouseDrag={() => {
        pressed = false;
      }}
      onMouseUp={(event) => {
        const activate = pressed && event.button === 0 && !selected();
        pressed = false;
        if (activate) {
          props.run();
        }
      }}
    >
      {props.label}
    </text>
  );
}

type Activity = Item<"reasoning" | "tool_group">;
type Thought = Item<"reasoning">["parts"][number];

function thoughtText(part: Thought): string {
  switch (part.content.kind) {
    case "text":
      return part.content.text;
    case "redacted":
      return "Reasoning withheld";
    case "empty":
      return "No reasoning text";
    default: {
      const unexpected: never = part.content;
      return unexpected;
    }
  }
}

function summary(item: Activity): string {
  if (item.kind === "reasoning") {
    const first = item.parts[0];
    const preview = first === undefined ? "" : thoughtText(first).slice(0, 100).split("\n")[0];
    return `Reasoning · ${preview ?? ""}`;
  }
  const running = item.runningCallId === undefined ? "" : " · running";
  const errors = item.failed === 0 ? "" : ` · ${item.failed} failed`;
  return item.summary + running + errors;
}

function ActivityRow(props: {
  readonly item: Activity;
  readonly view: TranscriptViewProps;
}): JSX.Element {
  const [expanded, setExpanded] = createSignal(false);
  const { item, view } = props;
  return (
    <box>
      <Action
        label={`${expanded() ? "▾" : "▸"} ${summary(item)}`}
        color={item.kind === "tool_group" && item.failed > 0 ? view.theme.error : view.theme.muted}
        run={() => {
          setExpanded((open) => !open);
        }}
      />
      <Show when={expanded()}>
        <box paddingLeft={2}>
          <For each={item.parts}>
            {(part) =>
              part.kind === "tool" ? (
                <ToolCard tool={part} view={view} />
              ) : (
                <text fg={view.theme.muted}>{thoughtText(part)}</text>
              )
            }
          </For>
        </box>
      </Show>
    </box>
  );
}

function delivery(input: Item<"user">["input"]): string {
  if (input.state === "rejected" || input.state === "dropped" || input.state === "withdrawn") {
    return input.reason ?? input.state;
  }
  if (input.turn !== undefined) {
    return input.turn.state;
  }
  const request = input.attempts.at(-1)?.request.body.kind;
  if (request === "steer") {
    return "steering";
  }
  return request === "queue" ? "queued" : input.state;
}

function runningTask(item: Item<"subagent">, tasks: TranscriptStore["tasks"]): string | undefined {
  // A task is recorded on the parent session. Never stop a sibling just
  // because it was started in the same session.
  const child = tasks.find((task) => task.childSessionId === item.sessionId);
  if (child !== undefined) {
    return child.status === "running" ? child.taskId : undefined;
  }
  const fallback = tasks.find((task) => {
    if (task.childSessionId !== undefined || task.taskType !== "agent") {
      return false;
    }
    return (
      task.taskId === item.sessionId ||
      (task.sessionId === item.sessionId && task.taskId === item.agentPath.at(-1))
    );
  });
  return fallback?.status === "running" ? fallback.taskId : undefined;
}

function Subagent(props: {
  readonly item: Item<"subagent">;
  readonly view: TranscriptViewProps;
}): JSX.Element {
  const { item, view } = props;
  const task = createMemo(() =>
    view.onStopTask === undefined ? undefined : runningTask(item, view.store.tasks),
  );
  return (
    <box
      flexDirection="row"
      paddingLeft={1}
      border={["left"]}
      borderColor={view.theme.subagentBorder}
    >
      <text fg={view.theme.accent} flexGrow={1}>
        {item.agentPath.length > 0 ? item.agentPath.join(" / ") : item.sessionId}
      </text>
      <Show when={task()} keyed>
        {(id) => (
          <Action label="[Stop]" color={view.theme.warning} run={() => view.onStopTask?.(id)} />
        )}
      </Show>
    </box>
  );
}

function requestState(item: Item<"app_request">): "Cancelled" | "Answered" | "Pending" {
  if (item.cancelled) {
    return "Cancelled";
  }
  return item.answered ? "Answered" : "Pending";
}

const requestColors = {
  Cancelled: "muted",
  Answered: "success",
  Pending: "warning",
} satisfies Record<ReturnType<typeof requestState>, keyof TranscriptViewProps["theme"]>;
const noticeColors = { danger: "error", warning: "warning", quiet: "muted" } satisfies Record<
  Item<"notice">["tone"],
  keyof TranscriptViewProps["theme"]
>;

function renderItem(item: TranscriptItem, view: TranscriptViewProps): JSX.Element {
  switch (item.kind) {
    case "user":
      return (
        <box
          border={["left"]}
          borderStyle="heavy"
          borderColor={view.theme.userBorder}
          backgroundColor={view.theme.surface}
          paddingX={1}
        >
          <text fg={view.theme.userBorder}>{`You · ${delivery(item.input)}`}</text>
          <text fg={view.theme.fg}>{item.input.input}</text>
        </box>
      );
    case "assistant_text":
      return (
        <markdown
          syntaxStyle={view.syntaxStyle}
          fg={view.theme.fg}
          streaming={view.isStreaming ?? false}
          content={item.text}
        />
      );
    case "reasoning":
    case "tool_group":
      return <ActivityRow item={item} view={view} />;
    case "tool_block":
      return <ToolCard tool={item.tool} view={view} />;
    case "subagent":
      return <Subagent item={item} view={view} />;
    case "app_request":
      return (
        <text fg={view.theme[requestColors[requestState(item)]]}>
          {`${requestState(item)} · ${item.text}`}
        </text>
      );
    case "notice":
      return (
        <text fg={view.theme[noticeColors[item.tone]]}>
          {item.reason === undefined ? item.text : `${item.text} · ${item.reason}`}
        </text>
      );
    default: {
      const unexpected: never = item;
      return unexpected;
    }
  }
}
