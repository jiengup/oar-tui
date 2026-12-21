import { useKeyboard } from "@opentui/solid";
import { Show, type JSX } from "solid-js";
import { useTheme } from "../theme.js";

export interface DialogFrameProps {
  readonly title: string;
  readonly subtitle?: string;
  readonly footerHint?: string;
  readonly maxWidth?: number;
  readonly onClose: () => void;
  readonly handleEscape?: boolean;
  readonly children: JSX.Element;
}

export function DialogFrame(props: DialogFrameProps): JSX.Element {
  const { palette } = useTheme();

  useKeyboard((key) => {
    if (props.handleEscape === false) {
      return;
    }
    if (key.name === "escape") {
      key.preventDefault();
      props.onClose();
    }
  });

  return (
    <box
      position="absolute"
      top={0}
      left={0}
      width="100%"
      height="100%"
      justifyContent="center"
      alignItems="center"
      padding={1}
    >
      <box
        flexDirection="column"
        width="88%"
        maxWidth={props.maxWidth ?? 78}
        maxHeight="90%"
        border={true}
        borderColor={palette().accent}
        backgroundColor={palette().surfaceElevated}
        padding={1}
        gap={1}
      >
        <box flexDirection="row" justifyContent="space-between" flexShrink={0}>
          <text fg={palette().accent}>{props.title}</text>
          <text
            fg={palette().muted}
            onMouseUp={() => {
              props.onClose();
            }}
          >
            [Esc close]
          </text>
        </box>

        <Show when={props.subtitle !== undefined && props.subtitle.length > 0}>
          <text fg={palette().muted}>{props.subtitle ?? ""}</text>
        </Show>

        <box flexDirection="column" flexGrow={1} minHeight={0} gap={1}>
          {props.children}
        </box>

        <Show when={props.footerHint !== undefined && props.footerHint.length > 0}>
          <text fg={palette().muted}>{props.footerHint ?? ""}</text>
        </Show>
      </box>
    </box>
  );
}
