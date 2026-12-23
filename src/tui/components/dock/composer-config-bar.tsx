import type { JSX } from "solid-js";
import { useTheme } from "../../theme.js";

export interface ComposerConfigBarProps {
  readonly runtimeId: string;
  readonly model?: string | undefined;
  readonly effort?: string | undefined;
}

export function ComposerConfigBar(props: ComposerConfigBarProps): JSX.Element {
  const { palette } = useTheme();
  const runtimeLabel = (): string => (props.runtimeId.length > 0 ? props.runtimeId : "none");
  const modelLabel = (): string => props.model ?? "default";
  const effortLabel = (): string => props.effort ?? "default";

  return (
    <box
      flexDirection="row"
      flexShrink={0}
      gap={2}
      backgroundColor={palette().surface}
      paddingLeft={1}
      paddingRight={1}
    >
      <box flexDirection="row" gap={1}>
        <text fg={palette().muted}>Runtime</text>
        <text fg={palette().accent}>{runtimeLabel()}</text>
      </box>
      <box flexDirection="row" gap={1}>
        <text fg={palette().muted}>Model</text>
        <text fg={props.model === undefined ? palette().muted : palette().fg}>{modelLabel()}</text>
      </box>
      <box flexDirection="row" gap={1}>
        <text fg={palette().muted}>Effort</text>
        <text fg={props.effort === undefined ? palette().muted : palette().fg}>{effortLabel()}</text>
      </box>
    </box>
  );
}
