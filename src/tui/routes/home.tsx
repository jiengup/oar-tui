import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard, usePaste, useTerminalDimensions } from "@opentui/solid";
import { createEffect, createMemo, createSignal, For, on, Show, type JSX } from "solid-js";
import type { HostSnapshot } from "../../host/index.js";
import type { StoredSessionRecord } from "../../storage/index.js";
import { ComposerConfigBar } from "../components/dock/composer-config-bar.js";
import {
  PromptTextarea,
  type PromptComposerHandle,
} from "../components/dock/prompt-textarea.js";
import type { SlashSuggestion } from "../slash-commands.js";
import { useTheme } from "../theme.js";

export interface HomeRuntimeItem {
  readonly id: string;
  readonly name: string;
}

export interface HomeRouteProps {
  readonly snapshot: HostSnapshot;
  readonly cwd: string;
  readonly runtimes: readonly HomeRuntimeItem[];
  readonly selectedRuntimeId: string;
  readonly selectedModel?: string | undefined;
  readonly selectedEffort?: string | undefined;
  readonly focused: boolean;
  readonly toast?: string | null;
  readonly onSelectRuntime: (runtimeId: string) => void;
  readonly suggestions: readonly SlashSuggestion[];
  readonly onSubmitPrompt: (text: string) => void | Promise<void>;
  readonly onResumeSession: (record: StoredSessionRecord) => void | Promise<void>;
  readonly composerRef?: (handle: PromptComposerHandle) => void;
  /** Clock used for relative session timestamps; injectable for deterministic tests. */
  readonly now?: () => number;
}

const HOME_CONTENT_MAX_WIDTH = 96;
const HOME_RECENT_SESSION_LIMIT = 5;
/** Below this terminal height the logo and spacing collapse so the composer stays on screen. */
const HOME_FULL_HEADER_MIN_HEIGHT = 24;

/**
 * Formats an ISO timestamp as a compact age label (`just now`, `5m ago`, `3h ago`, `2d ago`),
 * falling back to the calendar date for anything older than a week or unparsable input.
 */
export function formatSessionAge(iso: string, nowMs: number): string {
  const thenMs = Date.parse(iso);
  if (Number.isNaN(thenMs)) {
    return "";
  }
  const minutes = Math.floor(Math.max(0, nowMs - thenMs) / 60_000);
  if (minutes < 1) {
    return "just now";
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  if (days < 7) {
    return `${days}d ago`;
  }
  return iso.slice(0, 10);
}

function SectionTitle(props: { readonly children: JSX.Element }): JSX.Element {
  const { palette } = useTheme();
  return (
    <text fg={palette().fg} attributes={TextAttributes.BOLD} flexShrink={0}>
      {props.children}
    </text>
  );
}

export function HomeRoute(props: HomeRouteProps): JSX.Element {
  const { palette } = useTheme();
  const recentSessions = createMemo(() => props.snapshot.sessions.slice(0, HOME_RECENT_SESSION_LIMIT));
  const [selectedSession, setSelectedSession] = createSignal<string>();
  const selectedIndex = createMemo(() => recentSessions().findIndex((record) => record.id === selectedSession()));
  const size = useTerminalDimensions();
  let list: ScrollBoxRenderable | null = null;
  let composer: PromptComposerHandle | null = null;
  let typeNext = false;

  createEffect(on([size, selectedIndex], () => {
    const index = selectedIndex();
    const box = list;
    if (index === -1 || box === null) { return; }
    box.afterLayout(() => {
      if (index < box.scrollTop) { box.scrollTo(index); }
      else if (index >= box.scrollTop + box.height) { box.scrollTo(index - box.height + 1); }
    });
  }));

  const clearSelection = (): void => {
    typeNext = false;
    setSelectedSession(undefined);
  };
  usePaste(clearSelection);
  useKeyboard((key) => {
    const modified = key.ctrl || key.meta || key.super === true || key.shift;
    const moving = key.sequence === "j" || key.sequence === "k";
    const enter = key.name === "return" || key.name === "enter" || key.name === "kpenter";
    if (!props.focused || key.defaultPrevented || modified || typeNext ||
      (!moving && !enter && key.name !== "escape") ||
      list === null || list.height === 0 || composer?.getDraft() !== "") {
      clearSelection();
      return;
    }
    const sessions = recentSessions();
    const index = selectedIndex();
    if (moving) {
      const next = key.sequence === "j"
        ? sessions[index + 1] ?? sessions[0]
        : sessions[index - 1] ?? sessions.at(-1);
      if (next !== undefined) {
        key.preventDefault();
        setSelectedSession(next.id);
      }
      return;
    }
    setSelectedSession(undefined);
    typeNext = key.name === "escape";
    const target = sessions[index];
    if (enter && target !== undefined) {
      key.preventDefault();
      if (key.repeated !== true) { void props.onResumeSession(target); }
    }
  });

  const selectedRuntimeName = (): string =>
    props.runtimes.find((rt) => rt.id === props.selectedRuntimeId)?.name ?? props.selectedRuntimeId;
  const cycleRuntime = (): void => {
    const index = props.runtimes.findIndex((rt) => rt.id === props.selectedRuntimeId);
    const next = props.runtimes[index + 1] ?? props.runtimes[0];
    if (next !== undefined && next.id !== props.selectedRuntimeId) {
      props.onSelectRuntime(next.id);
    }
  };
  const runtimeNameOf = (runtimeId: string): string =>
    props.runtimes.find((rt) => rt.id === runtimeId)?.name ?? runtimeId;
  const nowMs = (): number => (props.now === undefined ? Date.now() : props.now());
  const roomy = (): boolean => size().height >= HOME_FULL_HEADER_MIN_HEIGHT;

  return (
    <box
      flexDirection="column"
      width="100%"
      height="100%"
      minHeight={0}
      alignItems="center"
      backgroundColor={palette().bg}
      paddingTop={1}
      paddingLeft={2}
      paddingRight={2}
      onMouseDown={clearSelection}
    >
      <box
        flexDirection="column"
        width="100%"
        maxWidth={HOME_CONTENT_MAX_WIDTH}
        flexGrow={1}
        minHeight={0}
        gap={1}
      >
        <box flexDirection="row" flexShrink={0} gap={2}>
          <Show when={roomy()}>
            <ascii_font text="oar" font="tiny" color={palette().accent} />
          </Show>
          <box flexDirection="column" flexShrink={1} minWidth={0}>
            <box flexDirection="row" gap={1}>
              <text fg={palette().fg} attributes={TextAttributes.BOLD}>oar-tui</text>
              <text fg={palette().muted}>·</text>
              <text fg={palette().muted}>Open Agent Runtime</text>
            </box>
            <Show when={roomy()}>
              <text fg={palette().muted} attributes={TextAttributes.DIM} wrapMode="none" truncate={true}>
                {props.cwd}
              </text>
            </Show>
          </box>
        </box>

        <box flexDirection="column" flexShrink={0}>
          <box flexDirection="row" gap={1}>
            <SectionTitle>Start building with</SectionTitle>
            <text fg={palette().accent} attributes={TextAttributes.BOLD}>{selectedRuntimeName()}</text>
          </box>
          <box flexDirection="row" gap={3} paddingTop={roomy() ? 1 : 0} paddingBottom={roomy() ? 1 : 0}>
            <For each={props.runtimes}>
              {(rt) => {
                const isSelected = (): boolean => rt.id === props.selectedRuntimeId;
                return (
                  <box
                    flexDirection="row"
                    gap={1}
                    onMouseUp={() => {
                      props.onSelectRuntime(rt.id);
                    }}
                  >
                    <text fg={isSelected() ? palette().accent : palette().muted}>
                      {isSelected() ? "●" : "○"}
                    </text>
                    <text
                      fg={isSelected() ? palette().fg : palette().muted}
                      attributes={isSelected() ? TextAttributes.BOLD : TextAttributes.NONE}
                    >
                      {rt.name}
                    </text>
                  </box>
                );
              }}
            </For>
            <Show when={props.runtimes.length > 1}>
              <text fg={palette().muted} flexShrink={0}>Tab switch</text>
            </Show>
          </box>
          <ComposerConfigBar
            runtimeId={props.selectedRuntimeId}
            model={props.selectedModel}
            effort={props.selectedEffort}
          />
          <PromptTextarea
            placeholder={`Ask ${selectedRuntimeName()} anything... (Enter to send, / for commands)`}
            focused={props.focused}
            suggestions={props.suggestions}
            onTab={cycleRuntime}
            onSubmit={props.onSubmitPrompt}
            handleRef={(handle) => {
              composer = handle;
              props.composerRef?.(handle);
            }}
          />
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
            <text fg={palette().error}>{props.snapshot.error?.message ?? ""}</text>
          </box>
        </Show>

        <Show when={props.toast !== null && props.toast !== undefined}>
          <text fg={palette().warning} flexShrink={0}>{props.toast ?? ""}</text>
        </Show>

        <Show when={recentSessions().length > 0}>
          <box flexDirection="column" flexGrow={1} minHeight={0} gap={roomy() ? 1 : 0}>
            <box flexDirection="row" gap={2} flexShrink={0}>
              <SectionTitle>Your Sessions</SectionTitle>
              <text fg={palette().muted} height={1} truncate={true}>
                {size().width < 54 ? "j/k · Enter open · Esc type" : "j/k select · Enter open · Esc type"}
              </text>
            </box>
            <scrollbox ref={(el) => { list = el; }} flexGrow={1} minHeight={0} focusable={false}>
              <For each={recentSessions()}>
                {(record) => (
                  <box
                    height={1}
                    flexShrink={0}
                    backgroundColor={selectedSession() === record.id ? palette().selectionBg : palette().bg}
                    flexDirection="row"
                    justifyContent="space-between"
                    gap={2}
                    onMouseUp={() => {
                      void props.onResumeSession(record);
                    }}
                  >
                    <box flexDirection="row" gap={1} flexShrink={1} minWidth={0}>
                      <text fg={palette().accent}>{selectedSession() === record.id ? "▸" : " "}</text>
                      <text fg={palette().fg} wrapMode="none" truncate={true}>{record.title}</text>
                    </box>
                    <box flexDirection="row" gap={1} flexShrink={0}>
                      <text fg={palette().muted}>{runtimeNameOf(record.runtimeId)}</text>
                      <text fg={palette().muted} attributes={TextAttributes.DIM}>
                        {formatSessionAge(record.updatedAt, nowMs())}
                      </text>
                    </box>
                  </box>
                )}
              </For>
            </scrollbox>
          </box>
        </Show>
      </box>
    </box>
  );
}
