import { useKeyboard } from "@opentui/solid";
import { createMemo, createSignal, Show, type JSX } from "solid-js";
import { DialogFrame } from "../../primitives/index.js";
import { useTheme } from "../../theme.js";
import { DialogList, handleListKey } from "./navigation.js";

export interface CommandPaletteItem {
  readonly id: string;
  readonly label: string;
  readonly shortcut?: string;
  readonly description: string;
  readonly opensDialog?: boolean;
  readonly run: () => void | Promise<void>;
}

export interface CommandPaletteDialogProps {
  readonly items: readonly CommandPaletteItem[];
  readonly initialId?: string | null;
  readonly onOpenChild?: (id: string) => void;
  readonly onClose: () => void;
}

export function CommandPaletteDialog(props: CommandPaletteDialogProps): JSX.Element {
  const { palette } = useTheme();
  const [query, setQuery] = createSignal("");
  const [filtering, setFiltering] = createSignal(false);
  const initialIndex = props.items.findIndex((item) => item.id === props.initialId);
  const [selectedIndex, setSelectedIndex] = createSignal(Math.max(0, initialIndex));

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
    if (item.opensDialog === true) { props.onOpenChild?.(item.id); }
    else { props.onClose(); }
    void item.run();
  };

  useKeyboard((key) => {
    const list = filtered();
    if (handleListKey(key, {
      length: list.length,
      index: clampedIndex(),
      move: (index) => { setSelectedIndex(index); },
      back: props.onClose,
      filtering: filtering(),
      forward: () => {
        const target = list[clampedIndex()];
        if (target?.opensDialog === true) { activate(target); }
      },
      choose: () => {
        const target = list[clampedIndex()];
        if (target !== undefined) { activate(target); }
      },
    })) { return; }
    if (key.name === "backspace") {
      key.preventDefault();
      if (query().length <= 1) { setFiltering(false); }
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
      const startFilter = !filtering() && key.sequence === "/";
      setFiltering(true);
      if (!startFilter) { setQuery((prev) => prev + key.sequence); }
      setSelectedIndex(0);
    }
  });

  return (
    <DialogFrame
      title="Command Palette"
      subtitle={filtering() ? `Filter: ${query()}` : "↑↓/jk move · ←/h back · →/l open · Enter run · / filter"}
      onClose={props.onClose}
    >
      <Show
        when={filtered().length > 0}
        fallback={<text fg={palette().muted}>No matching commands.</text>}
      >
        <DialogList items={filtered()} index={clampedIndex()}>
          {(item, isSelected) => (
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
              <text height={1} truncate={true} fg={isSelected() ? palette().selectionFg : palette().fg}>
                {`${isSelected() ? "▸ " : "  "}${item.label} — ${item.description}`}
              </text>
              <Show when={item.shortcut !== undefined}>
                <text height={1} truncate={true} fg={isSelected() ? palette().selectionFg : palette().muted}>
                  {item.shortcut ?? ""}
                </text>
              </Show>
            </box>
          )}
        </DialogList>
      </Show>
    </DialogFrame>
  );
}
