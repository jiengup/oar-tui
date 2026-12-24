import { TextAttributes } from "@opentui/core";
import type { JSX } from "solid-js";
import type { SessionStatusKind, SessionStatusSummary } from "../../storage/index.js";
import { useTheme, type ThemePalette } from "../theme.js";

export interface SessionStatusIndicator {
  readonly dot: string;
  readonly color: string;
  readonly label: string;
  readonly dim: boolean;
}

type StatusPaletteKey = "accent" | "warning" | "success" | "error" | "muted";

interface StatusVisualSpec {
  readonly dot: string;
  readonly colorKey: StatusPaletteKey;
  readonly dim: boolean;
}

const SESSION_STATUS_VISUALS: Readonly<Record<SessionStatusKind, StatusVisualSpec>> = {
  idle: { dot: "○", colorKey: "muted", dim: true },
  thinking: { dot: "●", colorKey: "accent", dim: false },
  compacting: { dot: "●", colorKey: "accent", dim: false },
  tool_calling: { dot: "●", colorKey: "warning", dim: false },
  stopping: { dot: "●", colorKey: "warning", dim: false },
  responding: { dot: "●", colorKey: "success", dim: false },
  waiting_input: { dot: "◉", colorKey: "warning", dim: false },
  failed: { dot: "●", colorKey: "error", dim: false },
};

export function sessionStatusIndicator(
  summary: SessionStatusSummary | undefined,
  palette: ThemePalette,
): SessionStatusIndicator {
  const kind: SessionStatusKind = summary?.kind ?? "idle";
  const visual = SESSION_STATUS_VISUALS[kind];
  return {
    dot: visual.dot,
    color: palette[visual.colorKey],
    label: summary?.label ?? "Idle",
    dim: visual.dim,
  };
}

export function SessionStatusBadge(props: {
  readonly summary: SessionStatusSummary | undefined;
}): JSX.Element {
  const { palette } = useTheme();
  const indicator = (): SessionStatusIndicator => sessionStatusIndicator(props.summary, palette());
  return (
    <box flexDirection="row" gap={1} flexShrink={0}>
      <text fg={indicator().color}>{indicator().dot}</text>
      <text
        fg={indicator().color}
        attributes={indicator().dim ? TextAttributes.DIM : TextAttributes.NONE}
      >
        {indicator().label}
      </text>
    </box>
  );
}
