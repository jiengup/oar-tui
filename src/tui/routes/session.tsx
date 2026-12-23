import type { ScrollBoxRenderable, SyntaxStyle } from "@opentui/core";
import { createEffect, Show, type JSX } from "solid-js";
import type { HostController, HostSnapshot } from "../../host/index.js";
import type { TranscriptStore } from "../../projection/index.js";
import {
  ComposerConfigBar,
  InteractiveDock,
  PromptTextarea,
  QueuedPromptDock,
  type PromptComposerHandle,
} from "../components/dock/index.js";
import { TranscriptView } from "../components/transcript/index.js";
import type { SlashSuggestion } from "../slash-commands.js";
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
  readonly selectedRuntimeId?: string | undefined;
  readonly selectedModel?: string | undefined;
  readonly selectedEffort?: string | undefined;
  readonly focused: boolean;
  readonly interruptArmed: boolean;
  readonly toast?: string | null;
  readonly suggestions: readonly SlashSuggestion[];
  readonly onSubmitPrompt: (text: string) => void | Promise<void>;
  readonly onWithdrawInput: (inputId: string) => void | Promise<void>;
  readonly onEditInput: (inputId: string, text: string) => void | Promise<void>;
  readonly onStopTask: (taskId: string) => void | Promise<void>;
  readonly onAnswerApproval?: HostController["answerApproval"];
  readonly onAnswerQuestion?: HostController["answerQuestion"];
  readonly composerRef?: (handle: PromptComposerHandle) => void;
  readonly scrollboxRef?: (el: ScrollBoxRenderable) => void;
  readonly interactiveDock?: JSX.Element;
  readonly renderTranscript?: (slot: TranscriptSlotProps) => JSX.Element;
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
  const isResuming = (): boolean => props.snapshot.mode === "resuming";
  const isReadOnly = (): boolean => props.snapshot.mode === "readonly_replay";
  const isBusy = (): boolean => props.store.status.kind !== "idle";
  const canWithdraw = (): boolean => props.snapshot.capabilities?.canWithdraw === true;
  const canStopTask = (): boolean => props.snapshot.capabilities?.canStopTask === true;
  const stallLabel = (): string | null => formatStallBanner(props.snapshot);
  const hasInteractiveDock = (): boolean =>
    props.store.pendingApprovals.length > 0 || props.store.pendingQuestions.length > 0;
  const composerDisabled = (): boolean => isReadOnly() || isResuming();
  const composerFocused = (): boolean => props.focused && !hasInteractiveDock() && !composerDisabled();
  let composerHandle: PromptComposerHandle | null = null;

  createEffect(() => {
    if (composerFocused()) {
      composerHandle?.focus();
    } else {
      composerHandle?.blur();
    }
  });

  const effectiveRuntimeId = (): string =>
    props.snapshot.runtimeId ?? props.selectedRuntimeId ?? "";
  const effectiveModel = (): string | undefined =>
    props.snapshot.view.model ?? props.snapshot.activeRecord?.model ?? props.selectedModel;
  const effectiveEffort = (): string | undefined =>
    props.snapshot.activeRecord?.effort ?? props.selectedEffort;

  const headerTitle = (): string => {
    const title = props.snapshot.activeRecord?.title ?? "Session";
    const rt = props.snapshot.runtimeId ?? "none";
    const model = props.snapshot.view.model ?? props.snapshot.activeRecord?.model;
    const modelSuffix = model === undefined ? "" : ` · ${model}`;
    let modeSuffix = "";
    if (isReadOnly()) {
      modeSuffix = " [read-only replay]";
    } else if (isResuming()) {
      modeSuffix = " [reconnecting...]";
    }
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
    return <TranscriptView {...slotProps} />;
  };

  const composerPlaceholder = (): string => {
    if (isResuming()) {
      return "Reconnecting to session...";
    }
    if (isReadOnly()) {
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
          <text fg={isResuming() || isBusy() ? palette().warning : palette().success}>
            {isResuming() ? "reconnecting" : props.store.status.label}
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

        <Show
          when={props.interactiveDock !== undefined}
          fallback={
            <InteractiveDock
              pendingApprovals={props.store.pendingApprovals}
              pendingQuestions={props.store.pendingQuestions}
              focused={props.focused}
              {...(props.onAnswerApproval === undefined
                ? {}
                : { onAnswerApproval: props.onAnswerApproval })}
              {...(props.onAnswerQuestion === undefined
                ? {}
                : { onAnswerQuestion: props.onAnswerQuestion })}
            />
          }
        >
          {props.interactiveDock}
        </Show>

        <Show when={props.interruptArmed}>
          <text fg={palette().warning}>
            Press Esc again to abort the current turn
          </text>
        </Show>

        <Show when={props.toast !== null && props.toast !== undefined}>
          <text fg={palette().accent}>{props.toast ?? ""}</text>
        </Show>

        <ComposerConfigBar
          runtimeId={effectiveRuntimeId()}
          model={effectiveModel()}
          effort={effectiveEffort()}
        />

        <PromptTextarea
          placeholder={composerPlaceholder()}
          focused={composerFocused()}
          disabled={composerDisabled()}
          suggestions={props.suggestions}
          onSubmit={props.onSubmitPrompt}
          handleRef={(handle) => {
            composerHandle = handle;
            props.composerRef?.(handle);
          }}
        />
      </box>
    </box>
  );
}
