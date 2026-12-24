import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { For, type JSX } from "solid-js";
import { useTheme } from "../theme.js";

export interface HomeRuntimeItem {
  readonly id: string;
  readonly name: string;
}

const SHORTCUT_LIMIT = 4;

export function runtimeShortcuts(runtimes: readonly HomeRuntimeItem[], selectedId: string): readonly HomeRuntimeItem[] {
  const visible = runtimes.slice(0, SHORTCUT_LIMIT);
  const current = runtimes.find((item) => item.id === selectedId);
  if (current !== undefined && !visible.includes(current)) {
    visible[SHORTCUT_LIMIT - 1] = current;
  }
  return visible;
}

interface HomeRuntimeShortcutsProps {
  readonly items: readonly HomeRuntimeItem[];
  readonly selectedId: string;
  readonly moreFocused: boolean;
  readonly roomy: boolean;
  readonly onSelect: (id: string) => void;
  readonly onMore: () => void;
}

export function HomeRuntimeShortcuts(props: HomeRuntimeShortcutsProps): JSX.Element {
  const { palette } = useTheme();
  const size = useTerminalDimensions();
  return (
    <box
      flexDirection="row"
      gap={size().width < 72 ? 1 : 3}
      paddingTop={props.roomy ? 1 : 0}
      paddingBottom={props.roomy ? 1 : 0}
    >
      <For each={props.items}>
        {(item) => {
          const active = (): boolean => item.id === props.selectedId;
          return (
            <box flexDirection="row" gap={1} minWidth={0} flexShrink={1} onMouseUp={() => { props.onSelect(item.id); }}>
              <text flexShrink={0} fg={active() ? palette().accent : palette().muted}>
                {active() ? "●" : "○"}
              </text>
              <text
                height={1}
                truncate={true}
                fg={active() ? palette().fg : palette().muted}
                attributes={active() ? TextAttributes.BOLD : TextAttributes.NONE}
              >
                {item.name}
              </text>
            </box>
          );
        }}
      </For>
      <text flexShrink={0} fg={props.moreFocused ? palette().accent : palette().muted} onMouseUp={props.onMore}>
        {props.moreFocused ? "▸ More" : "○ More"}
      </text>
      <text fg={palette().muted} flexShrink={0}>{props.moreFocused ? "Enter open" : "Tab switch"}</text>
    </box>
  );
}
