import { For, Show, type JSX } from "solid-js";
import type { HostSnapshot, RuntimeProbeSummary } from "../../host/index.js";
import type { StoredSessionRecord } from "../../storage/index.js";
import {
  PromptTextarea,
  type PromptComposerHandle,
} from "../components/dock/prompt-textarea.js";
import type { SlashSuggestion } from "../slash-commands.js";
import { useTheme } from "../theme.js";

export interface HomeRouteProps {
  readonly snapshot: HostSnapshot;
  readonly cwd: string;
  readonly selectedRuntimeId: string;
  readonly focused: boolean;
  readonly toast?: string | null;
  readonly onSelectRuntime: (runtimeId: string) => void;
  readonly suggestions: readonly SlashSuggestion[];
  readonly onSubmitPrompt: (text: string) => void | Promise<void>;
  readonly onResumeSession: (record: StoredSessionRecord) => void | Promise<void>;
  readonly composerRef?: (handle: PromptComposerHandle) => void;
}

function runtimeStatusLabel(rt: RuntimeProbeSummary): string {
  if (rt.installation.kind === "available") {
    const version =
      rt.installation.via === "executable" && rt.installation.version !== undefined
        ? ` v${rt.installation.version}`
        : "";
    return `ready${version}`;
  }
  if (rt.installation.kind === "not_found") {
    return "not installed";
  }
  return `unsupported (${rt.installation.reason})`;
}

export function HomeRoute(props: HomeRouteProps): JSX.Element {
  const { palette } = useTheme();
  const recentSessions = (): readonly StoredSessionRecord[] => props.snapshot.sessions.slice(0, 5);

  return (
    <box
      flexDirection="column"
      width="100%"
      height="100%"
      minHeight={0}
      backgroundColor={palette().bg}
      padding={1}
      gap={1}
    >
      <box flexDirection="column" flexShrink={0}>
        <text fg={palette().accent}>oar-tui · Open Agent Runtime</text>
        <text fg={palette().muted}>{`Workspace: ${props.cwd}`}</text>
      </box>

      <box
        flexDirection="column"
        flexGrow={1}
        minHeight={0}
        gap={1}
      >
        <box
          flexDirection="column"
          border={true}
          borderColor={palette().border}
          backgroundColor={palette().surface}
          paddingLeft={1}
          paddingRight={1}
        >
          <text fg={palette().fg}>Runtimes</text>
          <Show
            when={props.snapshot.runtimes.length > 0}
            fallback={<text fg={palette().muted}>Probing installed runtimes...</text>}
          >
            <For each={props.snapshot.runtimes}>
              {(rt) => {
                const isSelected = (): boolean => rt.id === props.selectedRuntimeId;
                return (
                  <box
                    flexDirection="row"
                    justifyContent="space-between"
                    onMouseUp={() => {
                      props.onSelectRuntime(rt.id);
                    }}
                  >
                    <text fg={isSelected() ? palette().accent : palette().fg}>
                      {`${isSelected() ? "●" : "○"} ${rt.name} (${rt.id})`}
                    </text>
                    <text
                      fg={
                        rt.installation.kind === "available"
                          ? palette().success
                          : palette().muted
                      }
                    >
                      {runtimeStatusLabel(rt)}
                    </text>
                  </box>
                );
              }}
            </For>
          </Show>
        </box>

        <Show when={recentSessions().length > 0}>
          <box
            flexDirection="column"
            border={true}
            borderColor={palette().border}
            backgroundColor={palette().surface}
            paddingLeft={1}
            paddingRight={1}
          >
            <text fg={palette().fg}>Recent Sessions (click to resume)</text>
            <For each={recentSessions()}>
              {(record) => (
                <box
                  flexDirection="row"
                  justifyContent="space-between"
                  onMouseUp={() => {
                    void props.onResumeSession(record);
                  }}
                >
                  <text fg={palette().fg}>{`▸ ${record.title}`}</text>
                  <text fg={palette().muted}>{record.runtimeId}</text>
                </box>
              )}
            </For>
          </box>
        </Show>

        <Show when={props.snapshot.error !== null}>
          <box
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
          <text fg={palette().warning}>{props.toast ?? ""}</text>
        </Show>
      </box>

      <PromptTextarea
        placeholder={`Start a session with ${props.selectedRuntimeId}... (Enter to send)`}
        focused={props.focused}
        suggestions={props.suggestions}
        onSubmit={props.onSubmitPrompt}
        {...(props.composerRef === undefined ? {} : { handleRef: props.composerRef })}
      />
    </box>
  );
}
