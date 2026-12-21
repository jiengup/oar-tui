import type { ApprovalDecision, ApprovalOption } from "@botiverse/oar/browser";
import type { ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/solid";
import { createMemo, createSignal, For, Show, type Accessor, type JSX } from "solid-js";
import type { TranscriptStore } from "../../../projection/index.js";
import { useTheme } from "../../theme.js";

export interface ApprovalDockProps {
  readonly pendingApprovals: TranscriptStore["pendingApprovals"];
  readonly focused: boolean;
  readonly onAnswer: (requestId: string, decision: ApprovalDecision) => void | Promise<void>;
}

// Both docks keep their submission latch inside the keyed request. A slow
// response to a withdrawn request must never disable its successor.
export function createReply<T>(
  focused: Accessor<boolean>,
  send: (answer: T) => void | Promise<void>,
): {
  readonly enabled: Accessor<boolean>;
  readonly status: Accessor<string>;
  readonly submit: (answer: T) => void;
} {
  const [busy, setBusy] = createSignal(false);
  const [status, setStatus] = createSignal("");
  const enabled = (): boolean => focused() && !busy();
  const submit = async (answer: T): Promise<void> => {
    if (!enabled()) {
      return;
    }
    setBusy(true);
    setStatus("Sending…");
    try {
      await send(answer);
      setStatus("Sent");
    } catch {
      // An adapter error may include sensitive user input.
      setStatus("Could not send. Try again.");
      setBusy(false);
    }
  };
  return {
    enabled,
    status,
    submit: (answer): void => {
      void submit(answer);
    },
  };
}

export function DockAction(props: {
  readonly label: string;
  readonly color: string;
  readonly enabled: boolean;
  readonly run: () => void;
}): JSX.Element {
  const renderer = useRenderer();
  const { palette } = useTheme();
  const selected = (): boolean => (renderer.getSelection()?.getSelectedText().length ?? 0) > 0;
  let pressed = false;
  return (
    <text
      selectable={false}
      fg={props.enabled ? props.color : palette().muted}
      onMouseDown={(event) => {
        pressed = event.button === 0 && props.enabled && !selected();
      }}
      onMouseDrag={() => {
        pressed = false;
      }}
      onMouseUp={(event) => {
        const activate = pressed && event.button === 0 && props.enabled && !selected();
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

function describe(input: unknown): string {
  if (typeof input === "string") {
    return input;
  }
  try {
    const result: unknown = JSON.stringify(input);
    return typeof result === "string" ? result : "Details unavailable";
  } catch {
    return "Details unavailable";
  }
}

function optionLabel(option: ApprovalOption): string {
  if (option.label !== undefined) {
    return option.label;
  }
  return option.kind === "acceptForSession" ? "Allow for session" : option.kind;
}

const shortcuts = {
  a: { kind: "allow_once" },
  r: { kind: "reject" },
  c: { kind: "cancel" },
} satisfies Record<string, ApprovalDecision>;

type Pending = ApprovalDockProps["pendingApprovals"][number];

function Approval(props: {
  readonly dock: ApprovalDockProps;
  readonly request: Pending;
}): JSX.Element {
  const { dock, request } = props;
  const { action, options } = request.prompt;
  const { palette } = useTheme();
  const size = useTerminalDimensions();
  const limit = (): number => {
    const available = Math.floor((size().height - 9) / 2);
    return Math.min(5, Math.max(1, available));
  };
  const details = createMemo(() => (action.input === undefined ? "" : describe(action.input)));
  const rows = (): number => {
    const width = Math.max(1, size().width - 10);
    const lines = [action.title ?? "", details()].flatMap((value) => value.split("\n"));
    return Math.min(
      limit(),
      lines.reduce((sum, line) => sum + Math.ceil(line.length / width), 0),
    );
  };
  const [cursor, setCursor] = createSignal(0);
  const reply = createReply<ApprovalDecision>(
    () => dock.focused,
    async (decision) => {
      await dock.onAnswer(request.requestId, decision);
    },
  );
  let list: ScrollBoxRenderable | null = null;
  let detailBox: ScrollBoxRenderable | null = null;
  const choose = (index: number): void => {
    const option = options[index];
    if (option !== undefined) {
      reply.submit({ kind: "option", optionId: option.optionId });
    }
  };
  useKeyboard((key) => {
    if (
      !reply.enabled() ||
      key.defaultPrevented ||
      key.ctrl ||
      key.meta ||
      key.super === true ||
      key.shift
    ) {
      return;
    }
    const { name } = key;
    if (name === "left" || name === "right") {
      detailBox?.scrollBy(name === "left" ? -1 : 1);
    } else if (name === "up" || name === "down") {
      if (options.length > 0) {
        const next = (cursor() + (name === "up" ? -1 : 1) + options.length) % options.length;
        setCursor(next);
        list?.scrollChildIntoView(`approval-${next}`);
      }
    } else if (key.repeated === true) {
      return;
    } else if (name === "return" || name === "kpenter") {
      choose(cursor());
    } else if (/^[1-9]$/u.test(name)) {
      choose(Number(name) - 1);
    } else if (name === "a" || name === "r" || name === "c") {
      reply.submit(shortcuts[name]);
    } else {
      return;
    }
    key.preventDefault();
    key.stopPropagation();
  });

  return (
    <box
      border={true}
      borderColor={palette().warning}
      backgroundColor={palette().surface}
      paddingX={1}
      flexShrink={0}
    >
      <text fg={palette().warning}>
        {`Approval 1/${dock.pendingApprovals.length} · ${request.agentPath.join(" / ") || "Main"} · ${action.toolName ?? action.kind ?? request.type}`}
      </text>
      <scrollbox
        ref={(el) => {
          detailBox = el;
        }}
        height={rows()}
      >
        <Show when={action.title}>
          <text fg={palette().fg}>{action.title}</text>
        </Show>
        <Show when={action.input !== undefined}>
          <text fg={palette().muted}>{details()}</text>
        </Show>
      </scrollbox>
      <Show when={options.length > 0}>
        <scrollbox
          ref={(el) => {
            list = el;
          }}
          height={Math.min(options.length, limit())}
        >
          <For each={options}>
            {(option, index) => (
              <box id={`approval-${index()}`}>
                <DockAction
                  enabled={reply.enabled()}
                  label={`${cursor() === index() ? "›" : " "} ${index() + 1}. ${optionLabel(option)}`}
                  color={cursor() === index() ? palette().accent : palette().fg}
                  run={() => {
                    choose(index());
                  }}
                />
              </box>
            )}
          </For>
        </scrollbox>
      </Show>
      <text fg={palette().muted}>
        {options.length > 0 ? "←→ Scroll details · ↑↓ Select · Enter Confirm" : "←→ Scroll details"}
      </text>
      <box flexDirection="row" gap={2} flexWrap="wrap">
        <DockAction
          enabled={reply.enabled()}
          color={palette().success}
          label="[a] Allow once"
          run={() => {
            reply.submit(shortcuts.a);
          }}
        />
        <DockAction
          enabled={reply.enabled()}
          color={palette().error}
          label="[r] Reject"
          run={() => {
            reply.submit(shortcuts.r);
          }}
        />
        <DockAction
          enabled={reply.enabled()}
          color={palette().muted}
          label="[c] Cancel"
          run={() => {
            reply.submit(shortcuts.c);
          }}
        />
      </box>
      <Show when={reply.status()}>
        <text fg={palette().warning}>{reply.status()}</text>
      </Show>
    </box>
  );
}

export function ApprovalDock(props: ApprovalDockProps): JSX.Element {
  return (
    <Show keyed when={props.pendingApprovals[0]}>
      {(request) => <Approval dock={props} request={request} />}
    </Show>
  );
}
