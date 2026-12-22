import { useBindings } from "@opentui/keymap/solid";
import { useTerminalDimensions } from "@opentui/solid";
import { createMemo, For, Show, type JSX } from "solid-js";
import type { SlashSuggestion } from "../../slash-commands.js";
import { useTheme } from "../../theme.js";

export function SlashSuggestions(props: {
  readonly items: readonly SlashSuggestion[];
  readonly index: number;
  readonly onComplete: (label: string) => void;
  readonly onDismiss: () => void;
}): JSX.Element {
  const { palette } = useTheme();
  const size = useTerminalDimensions();
  // Leave room for the composer, the bottom margin and one line of hints.
  const count = (): number => Math.min(6, Math.max(1, size().height - 8));
  const start = createMemo((previous: number) => {
    const last = Math.max(0, props.items.length - count());
    return Math.min(last, props.index, Math.max(previous, props.index - count() + 1));
  }, 0);
  const visible = createMemo(() => props.items.slice(start(), start() + count()));

  // Escape dismisses this menu before the global double-Escape interrupt.
  useBindings(() => ({
    priority: 200,
    bindings: [{ key: "escape", cmd: props.onDismiss }],
  }));

  return (
    <box
      position="absolute"
      bottom="100%"
      marginBottom={1}
      left={-1}
      right={-1}
      flexDirection="column"
      backgroundColor={palette().surfaceElevated}
    >
      <Show when={size().height > 8}>
        <text height={1} truncate={true} fg={palette().accent}>
          {`  Commands  ${props.index + 1}/${props.items.length}`}
        </text>
      </Show>
      <For each={visible()}>
        {(item, index) => {
          const selected = (): boolean => props.index === start() + index();
          return (
            <box
              height={1}
              paddingLeft={1}
              backgroundColor={selected() ? palette().selectionBg : palette().surfaceElevated}
              onMouseUp={() => { props.onComplete(item.label); }}
            >
              <text height={1} truncate={true} fg={selected() ? palette().selectionFg : palette().fg}>
                {`${selected() ? "▸ " : "  "}${item.label.padEnd(11)}${item.description}`}
              </text>
            </box>
          );
        }}
      </For>
    </box>
  );
}
