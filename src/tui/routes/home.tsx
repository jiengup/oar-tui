import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { For, Show, type JSX } from "solid-js";
import type { HostSnapshot } from "../../host/index.js";
import type { SessionStatusSummary, StoredSessionRecord } from "../../storage/index.js";
import { ComposerConfigBar } from "../components/dock/composer-config-bar.js";
import {
  PromptTextarea,
  type PromptComposerHandle,
} from "../components/dock/prompt-textarea.js";
import type { SlashSuggestion } from "../slash-commands.js";
import { useTheme, type ThemePalette } from "../theme.js";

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

export interface SessionStatusIndicator {
  readonly dot: string;
  readonly color: string;
  readonly label: string;
  readonly dim: boolean;
}

export function sessionStatusIndicator(
  summary: SessionStatusSummary | undefined,
  palette: ThemePalette,
): SessionStatusIndicator {
  const kind = summary?.kind ?? "idle";
  const label = summary?.label ?? "Idle";
  if (kind === "thinking" || kind === "compacting") {
    return { dot: "●", color: palette.accent, label, dim: false };
  }
  if (kind === "tool_calling" || kind === "stopping") {
    return { dot: "●", color: palette.warning, label, dim: false };
  }
  if (kind === "responding") {
    return { dot: "●", color: palette.success, label, dim: false };
  }
  if (kind === "waiting_input") {
    return { dot: "◉", color: palette.warning, label, dim: false };
  }
  if (kind === "failed") {
    return { dot: "●", color: palette.error, label, dim: false };
  }
  return { dot: "○", color: palette.muted, label, dim: true };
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
  const recentSessions = (): readonly StoredSessionRecord[] =>
    props.snapshot.sessions.slice(0, HOME_RECENT_SESSION_LIMIT);
  const selectedRuntimeName = (): string =>
    props.runtimes.find((rt) => rt.id === props.selectedRuntimeId)?.name ?? props.selectedRuntimeId;
  const runtimeNameOf = (runtimeId: string): string =>
    props.runtimes.find((rt) => rt.id === runtimeId)?.name ?? runtimeId;
  const nowMs = (): number => (props.now === undefined ? Date.now() : props.now());
  const size = useTerminalDimensions();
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
            onSubmit={props.onSubmitPrompt}
            {...(props.composerRef === undefined ? {} : { handleRef: props.composerRef })}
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
          <box flexDirection="column" minHeight={0}>
            <SectionTitle>Your Sessions</SectionTitle>
            <box flexDirection="column" paddingTop={1}>
              <For each={recentSessions()}>
                {(record) => {
                  const indicator = (): SessionStatusIndicator =>
                    sessionStatusIndicator(props.snapshot.sessionStatuses[record.id], palette());
                  return (
                    <box
                      flexDirection="row"
                      justifyContent="space-between"
                      gap={2}
                      onMouseUp={() => {
                        void props.onResumeSession(record);
                      }}
                    >
                      <box flexDirection="row" gap={1} flexShrink={1} minWidth={0}>
                        <text fg={palette().accent}>▸</text>
                        <text fg={palette().fg} wrapMode="none" truncate={true}>{record.title}</text>
                      </box>
                      <box flexDirection="row" gap={2} flexShrink={0}>
                        <box flexDirection="row" gap={1} flexShrink={0}>
                          <text fg={indicator().color}>{indicator().dot}</text>
                          <text
                            fg={indicator().color}
                            attributes={indicator().dim ? TextAttributes.DIM : TextAttributes.NONE}
                          >
                            {indicator().label}
                          </text>
                        </box>
                        <text fg={palette().muted}>{runtimeNameOf(record.runtimeId)}</text>
                        <text fg={palette().muted} attributes={TextAttributes.DIM}>
                          {formatSessionAge(record.updatedAt, nowMs())}
                        </text>
                      </box>
                    </box>
                  );
                }}
              </For>
            </box>
          </box>
        </Show>
      </box>
    </box>
  );
}
