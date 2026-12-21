import type { ScrollBoxRenderable, SyntaxStyle } from "@opentui/core";
import { For, Show, type JSX } from "solid-js";
import type { HostSnapshot } from "../../host/index.js";
import type { TranscriptStore } from "../../projection/index.js";
import {
  PromptTextarea,
  type PromptComposerHandle,
} from "../components/dock/prompt-textarea.js";
import { QueuedPromptDock } from "../components/dock/queued-dock.js";
import { useTheme, type ThemePalette } from "../theme.js";

export interface TranscriptSlotProps {
  readonly store: TranscriptStore;
  readonly theme: ThemePalette;
  readonly syntaxStyle: SyntaxStyle;
  readonly isStreaming: boolean;
  readonly emptyHint: string;
  readonly onStopTask?: (taskId: string) => void;
  readonly scrollboxRef?: (el: ScrollBoxRenderable) => void;
}

export interface SessionRouteProps {
  readonly snapshot: HostSnapshot;
  readonly store: TranscriptStore;
  readonly focused: boolean;
  readonly interruptArmed: boolean;
  readonly toast?: string | null;
  readonly onSubmitPrompt: (text: string) => void | Promise<void>;
  readonly onWithdrawInput: (inputId: string) => void | Promise<void>;
  readonly onEditInput: (inputId: string, text: string) => void | Promise<void>;
  readonly onStopTask: (taskId: string) => void | Promise<void>;
  readonly composerRef?: (handle: PromptComposerHandle) => void;
  readonly scrollboxRef?: (el: ScrollBoxRenderable) => void;
  readonly renderTranscript?: (slot: TranscriptSlotProps) => JSX.Element;
}

function formatFallbackItem(current: TranscriptStore["itemsByKey"][string] | undefined): string {
  if (current === undefined) {
    return "";
  }
  switch (current.kind) {
    case "user":
      return `┃ ${current.input.input}`;
    case "assistant_text":
      return current.text;
    case "reasoning":
      return `[Reasoning · ${String(current.parts.length)} parts]`;
    case "tool_group":
      return `[Tools] ${current.summary}`;
    case "tool_block":
      return `[Tool] ${current.tool.label}`;
    case "subagent":
      return `[Subagent] ${current.agentPath.join(" / ")}`;
    case "app_request":
      return `[Request] ${current.text}`;
    case "notice":
      return `[Notice] ${current.text}`;
  }
  return "";
}

function DefaultTranscriptFallback(props: TranscriptSlotProps): JSX.Element {
  return (
    <scrollbox
      {...(props.scrollboxRef === undefined ? {} : { ref: props.scrollboxRef })}
      flexGrow={1}
      minHeight={0}
      stickyScroll={true}
      stickyStart="bottom"
      contentOptions={{ layoutMode: "list" }}
      paddingLeft={1}
      paddingRight={1}
    >
      <Show
        when={props.store.rows.length > 0}
        fallback={<text fg={props.theme.muted}>{props.emptyHint}</text>}
      >
        <For each={props.store.rows}>
          {(row) => (
            <box flexDirection="column" paddingBottom={1}>
              <text fg={props.theme.fg}>
                {formatFallbackItem(props.store.itemsByKey[row.key])}
              </text>
            </box>
          )}
        </For>
      </Show>
    </scrollbox>
  );
}

function formatStallBanner(snapshot: HostSnapshot): string | null {
  const stall = snapshot.stall;
  if (stall === null) {
    return null;
  }
  const secs = Math.max(1, Math.round(stall.silentForMs / 1000));
  return `Silent ${String(secs)}s (last: ${stall.lastRecordKind})`;
}

export function SessionRoute(props: SessionRouteProps): JSX.Element {
  const { palette, syntaxStyle } = useTheme();
  const isBusy = (): boolean => props.store.status.kind !== "idle";
  const canWithdraw = (): boolean => props.snapshot.capabilities?.canWithdraw === true;
  const canStopTask = (): boolean => props.snapshot.capabilities?.canStopTask === true;
  const stallLabel = (): string | null => formatStallBanner(props.snapshot);

  const headerTitle = (): string => {
    const title = props.snapshot.activeRecord?.title ?? "Session";
    const rt = props.snapshot.runtimeId ?? "none";
    const model = props.snapshot.view.model ?? props.snapshot.activeRecord?.model;
    const modelSuffix = model === undefined ? "" : ` · ${model}`;
    const modeSuffix = props.snapshot.mode === "readonly_replay" ? " [read-only replay]" : "";
    return `${rt}${modelSuffix} · ${title}${modeSuffix}`;
  };

  const renderTranscriptView = (): JSX.Element => {
    const slotProps: TranscriptSlotProps = {
      store: props.store,
      theme: palette(),
      syntaxStyle: syntaxStyle(),
      isStreaming: isBusy(),
      emptyHint: "Send a message to start the conversation.",
      ...(canStopTask()
        ? {
            onStopTask: (taskId: string): void => {
              void props.onStopTask(taskId);
            },
          }
        : {}),
      ...(props.scrollboxRef === undefined ? {} : { scrollboxRef: props.scrollboxRef }),
    };

    if (props.renderTranscript !== undefined) {
      return props.renderTranscript(slotProps);
    }
    return <DefaultTranscriptFallback {...slotProps} />;
  };

  const composerPlaceholder = (): string => {
    if (props.snapshot.mode === "readonly_replay") {
      return "Read-only replay · type /new to open a live session";
    }
    if (isBusy()) {
      return "Running — Enter to steer/queue · Esc×2 to abort";
    }
    return "Message the agent... (Enter to send, Shift+Enter for newline, /help)";
  };

  return (
    <box
      flexDirection="column"
      width="100%"
      height="100%"
      minHeight={0}
      backgroundColor={palette().bg}
    >
      <box
        flexDirection="row"
        justifyContent="space-between"
        flexShrink={0}
        backgroundColor={palette().headerBg}
        paddingLeft={1}
        paddingRight={1}
      >
        <text fg={palette().accent}>{headerTitle()}</text>
        <box flexDirection="row" gap={2} flexShrink={0}>
          <Show when={stallLabel() !== null}>
            <text fg={palette().warning}>{stallLabel() ?? ""}</text>
          </Show>
          <text fg={isBusy() ? palette().warning : palette().success}>
            {props.store.status.label}
          </text>
        </box>
      </box>

      <Show when={props.snapshot.error !== null}>
        <box
          flexShrink={0}
          border={true}
          borderColor={palette().error}
          backgroundColor={palette().surface}
          paddingLeft={1}
          paddingRight={1}
        >
          <text fg={palette().error}>
            {props.snapshot.error?.message ?? "Session error"}
          </text>
        </box>
      </Show>

      <box flexDirection="column" flexGrow={1} minHeight={0}>
        {renderTranscriptView()}
      </box>

      <box flexDirection="column" flexShrink={0} paddingLeft={1} paddingRight={1} paddingBottom={1}>
        <QueuedPromptDock
          pendingInputs={props.store.pendingInputs}
          canWithdraw={canWithdraw()}
          onWithdraw={(id) => {
            void props.onWithdrawInput(id);
          }}
          onEdit={(id, text) => {
            void props.onEditInput(id, text);
          }}
        />

        <Show when={props.interruptArmed}>
          <text fg={palette().warning}>
            Press Esc again to abort the current turn
          </text>
        </Show>

        <Show when={props.toast !== null && props.toast !== undefined}>
          <text fg={palette().accent}>{props.toast ?? ""}</text>
        </Show>

        <PromptTextarea
          placeholder={composerPlaceholder()}
          focused={props.focused}
          disabled={props.snapshot.mode === "readonly_replay"}
          onSubmit={props.onSubmitPrompt}
          {...(props.composerRef === undefined ? {} : { handleRef: props.composerRef })}
        />
      </box>
    </box>
  );
}
