import type { KeyEvent } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { createMemo, createSelector, For, type Accessor, type JSX } from "solid-js";

interface ListActions {
  readonly length: number;
  readonly index: number;
  readonly move: (index: number) => void;
  readonly choose: () => void;
  readonly back: () => void;
  readonly forward?: () => void;
  readonly filtering?: boolean;
}

export function handleListKey(key: KeyEvent, actions: ListActions): boolean {
  if (key.defaultPrevented || key.ctrl || key.meta || key.super === true || key.shift) {
    return false;
  }
  const letter = actions.filtering === true ? "" : key.sequence;
  const down = key.name === "down" || letter === "j";
  const up = key.name === "up" || letter === "k";
  const back = key.name === "left" || letter === "h";
  const forward = key.name === "right" || letter === "l";
  const enter = key.name === "return" || key.name === "enter" || key.name === "kpenter";
  if (!down && !up && !back && !forward && !enter) {
    return false;
  }
  key.preventDefault();
  if (down || up) {
    if (actions.length > 0) {
      actions.move((actions.index + (down ? 1 : -1) + actions.length) % actions.length);
    }
  } else if (key.repeated !== true) {
    if (back) {
      actions.back();
    } else if (actions.length > 0) {
      const activate = forward ? actions.forward ?? actions.choose : actions.choose;
      activate();
    }
  }
  return true;
}

// DialogFrame reserves a one-cell outer margin, 90% max height, then eight
// rows for borders, padding, title, subtitle and the two gaps between them.
export function DialogList<T>(props: {
  readonly items: readonly T[];
  readonly index: number;
  readonly rowHeight?: number;
  readonly children: (item: T, selected: Accessor<boolean>) => JSX.Element;
}): JSX.Element {
  const size = useTerminalDimensions();
  const count = createMemo(() => {
    const available = Math.floor((size().height - 2) * 0.9) - 8;
    return Math.max(1, Math.floor(available / (props.rowHeight ?? 1)));
  });
  const start = createMemo((previous: number) => {
    const last = Math.max(0, props.items.length - count());
    return Math.min(last, props.index, Math.max(previous, props.index - count() + 1));
  }, 0);
  const visible = createMemo(() => props.items.slice(start(), start() + count()));
  const selected = createSelector(() => props.index - start());
  return (
    <box flexDirection="column" flexShrink={0}>
      <For each={visible()}>
        {(item, index) => props.children(item, () => selected(index()))}
      </For>
    </box>
  );
}
