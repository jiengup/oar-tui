import { createDefaultOpenTuiKeymap } from "@opentui/keymap/opentui";
import { KeymapProvider, useBindings } from "@opentui/keymap/solid";
import { useRenderer } from "@opentui/solid";
import { createMemo, type Accessor, type JSX } from "solid-js";

export type KeymapMode = "base" | "modal";

export interface GlobalKeymapActions {
  readonly mode: Accessor<KeymapMode>;
  readonly onClearInput: () => void;
  readonly onExit: () => void;
  readonly onEscape: () => void;
  readonly onCommandPalette: () => void;
  readonly onScrollPageUp?: () => void;
  readonly onScrollPageDown?: () => void;
}

export interface GlobalKeymapProps {
  readonly actions: GlobalKeymapActions;
  readonly children: JSX.Element;
}

function GlobalBindings(props: { readonly actions: GlobalKeymapActions }): null {
  useBindings(() => ({
    priority: 100,
    bindings: [
      {
        key: "ctrl+c",
        cmd: (): void => {
          if (props.actions.mode() === "base") {
            props.actions.onClearInput();
          }
        },
      },
      {
        key: "ctrl+d",
        cmd: (): void => {
          props.actions.onExit();
        },
      },
      {
        key: "escape",
        preventDefault: false,
        cmd: (): void => {
          if (props.actions.mode() === "base") {
            props.actions.onEscape();
          }
        },
      },
      {
        key: "ctrl+p",
        cmd: (): void => {
          if (props.actions.mode() === "base") {
            props.actions.onCommandPalette();
          }
        },
      },
      {
        key: "pageup",
        cmd: (): void => {
          if (props.actions.mode() === "base") {
            props.actions.onScrollPageUp?.();
          }
        },
      },
      {
        key: "pagedown",
        cmd: (): void => {
          if (props.actions.mode() === "base") {
            props.actions.onScrollPageDown?.();
          }
        },
      },
    ],
  }));

  return null;
}

export function GlobalKeymapProvider(props: GlobalKeymapProps): JSX.Element {
  const renderer = useRenderer();
  const keymap = createMemo(() => createDefaultOpenTuiKeymap(renderer));

  return (
    <KeymapProvider keymap={keymap()}>
      <GlobalBindings actions={props.actions} />
      {props.children}
    </KeymapProvider>
  );
}
