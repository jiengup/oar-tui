import { useKeyboard } from "@opentui/solid";
import { createMemo, createSignal, For, Show, type JSX } from "solid-js";
import { DialogFrame } from "../../primitives/index.js";
import { useTheme } from "../../theme.js";

export interface CommandPaletteItem {
  readonly id: string;
  readonly label: string;
  readonly shortcut?: string;
  readonly description: string;
  readonly run: () => void | Promise<void>;
}

export interface CommandPaletteDialogProps {
  readonly items: readonly CommandPaletteItem[];
  readonly onClose: () => void;
}

export function CommandPaletteDialog(props: CommandPaletteDialogProps): JSX.Element {
  const { palette } = useTheme();
  const [query, setQuery] = createSignal("");
  const [selectedIndex, setSelectedIndex] = createSignal(0);

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase();
    if (q.length === 0) {
      return props.items;
    }
    return props.items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q),
    );
  });

  const clampedIndex = createMemo(() => {
    const list = filtered();
    if (list.length === 0) {
      return 0;
    }
    return Math.min(selectedIndex(), list.length - 1);
  });

  const activate = (item: CommandPaletteItem): void => {
    props.onClose();
    void item.run();
  };

  useKeyboard((key) => {
    const list = filtered();
    if (key.name === "down") {
      key.preventDefault();
      if (list.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % list.length);
      }
      return;
    }
    if (key.name === "up") {
      key.preventDefault();
      if (list.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + list.length) % list.length);
      }
      return;
    }
    if (key.name === "return" || key.name === "enter") {
      key.preventDefault();
      const target = list[clampedIndex()];
      if (target !== undefined) {
        activate(target);
      }
      return;
    }
    if (key.name === "backspace") {
      key.preventDefault();
      setQuery((prev) => prev.slice(0, -1));
      setSelectedIndex(0);
      return;
    }
    if (
      key.sequence.length === 1 &&
      !key.ctrl &&
      !key.meta &&
      key.super !== true &&
      key.sequence >= " "
    ) {
      key.preventDefault();
      setQuery((prev) => prev + key.sequence);
      setSelectedIndex(0);
    }
  });

  return (
    <DialogFrame
      title="Command Palette"
      subtitle={query().length > 0 ? `Filter: ${query()}` : "Type to filter · Up/Down to select · Enter to run"}
      onClose={props.onClose}
    >
      <Show
        when={filtered().length > 0}
        fallback={<text fg={palette().muted}>No matching commands.</text>}
      >
        <box flexDirection="column" gap={0}>
          <For each={filtered()}>
            {(item, idx) => {
              const isSelected = (): boolean => idx() === clampedIndex();
              return (
                <box
                  flexDirection="row"
                  justifyContent="space-between"
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={isSelected() ? palette().selectionBg : palette().surfaceElevated}
                  onMouseUp={() => {
                    activate(item);
                  }}
                >
                  <text fg={isSelected() ? palette().selectionFg : palette().fg}>
                    {`${isSelected() ? "▸ " : "  "}${item.label} — ${item.description}`}
                  </text>
                  <Show when={item.shortcut !== undefined}>
                    <text fg={isSelected() ? palette().selectionFg : palette().muted}>
                      {item.shortcut ?? ""}
                    </text>
                  </Show>
                </box>
              );
            }}
          </For>
        </box>
      </Show>
    </DialogFrame>
  );
}
