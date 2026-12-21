import type { ConversationInput } from "@botiverse/oar/observe";
import { For, Show, type JSX } from "solid-js";
import { useTheme } from "../../theme.js";

export interface QueuedPromptDockProps {
  readonly pendingInputs: readonly ConversationInput[];
  readonly canWithdraw: boolean;
  readonly onWithdraw?: (inputId: string) => void;
  readonly onEdit?: (inputId: string, text: string) => void;
}

const PREVIEW_MAX_CHARS = 72;

function singleLinePreview(text: string): string {
  const compact = text.replaceAll(/\s+/gu, " ").trim();
  if (compact.length <= PREVIEW_MAX_CHARS) {
    return compact;
  }
  return `${compact.slice(0, PREVIEW_MAX_CHARS - 1)}…`;
}

function inputBadge(input: ConversationInput): string {
  if (input.turn?.state === "queued") {
    return "queued";
  }
  if (input.turn?.state === "active") {
    return "active";
  }
  return input.state;
}

export function QueuedPromptDock(props: QueuedPromptDockProps): JSX.Element {
  const { palette } = useTheme();

  return (
    <Show when={props.pendingInputs.length > 0}>
      <box
        flexDirection="column"
        flexShrink={0}
        border={true}
        borderColor={palette().warning}
        backgroundColor={palette().surface}
        paddingLeft={1}
        paddingRight={1}
      >
        <text fg={palette().warning}>
          {`Pending inputs (${String(props.pendingInputs.length)})${
            props.canWithdraw ? "" : " · native queue"
          }`}
        </text>
        <For each={props.pendingInputs}>
          {(item) => {
            const inputId = item.inputId;
            return (
              <box flexDirection="row" justifyContent="space-between" gap={1}>
                <text fg={palette().fg}>
                  {`[${inputBadge(item)}] ${singleLinePreview(item.input)}`}
                </text>
                <Show when={props.canWithdraw && inputId !== undefined}>
                  <box flexDirection="row" gap={1} flexShrink={0}>
                    <box
                      onMouseUp={() => {
                        if (inputId !== undefined) {
                          props.onEdit?.(inputId, item.input);
                        }
                      }}
                    >
                      <text fg={palette().accent}>[Edit]</text>
                    </box>
                    <box
                      onMouseUp={() => {
                        if (inputId !== undefined) {
                          props.onWithdraw?.(inputId);
                        }
                      }}
                    >
                      <text fg={palette().error}>[Withdraw]</text>
                    </box>
                  </box>
                </Show>
              </box>
            );
          }}
        </For>
      </box>
    </Show>
  );
}
