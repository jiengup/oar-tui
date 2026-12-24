import { describe, expect, test } from "vitest";
import { sessionStatusIndicator } from "../../src/tui/routes/home.js";
import { DARK_THEME, LIGHT_THEME } from "../../src/tui/theme.js";

describe("sessionStatusIndicator", () => {
  const ts = "2026-12-24T12:00:00.000Z";

  test("maps every SessionStatusKind to themed dot, color, and dim flag", () => {
    expect(sessionStatusIndicator(undefined, DARK_THEME)).toEqual({
      dot: "○",
      color: DARK_THEME.muted,
      label: "Idle",
      dim: true,
    });
    expect(
      sessionStatusIndicator({ kind: "thinking", label: "Thinking", updatedAt: ts }, DARK_THEME),
    ).toEqual({
      dot: "●",
      color: DARK_THEME.accent,
      label: "Thinking",
      dim: false,
    });
    expect(
      sessionStatusIndicator({ kind: "compacting", label: "Compacting", updatedAt: ts }, LIGHT_THEME),
    ).toEqual({
      dot: "●",
      color: LIGHT_THEME.accent,
      label: "Compacting",
      dim: false,
    });
    expect(
      sessionStatusIndicator({ kind: "tool_calling", label: "Tool", updatedAt: ts }, DARK_THEME),
    ).toEqual({
      dot: "●",
      color: DARK_THEME.warning,
      label: "Tool",
      dim: false,
    });
    expect(
      sessionStatusIndicator({ kind: "stopping", label: "Stopping", updatedAt: ts }, LIGHT_THEME),
    ).toEqual({
      dot: "●",
      color: LIGHT_THEME.warning,
      label: "Stopping",
      dim: false,
    });
    expect(
      sessionStatusIndicator({ kind: "responding", label: "Responding", updatedAt: ts }, LIGHT_THEME),
    ).toEqual({
      dot: "●",
      color: LIGHT_THEME.success,
      label: "Responding",
      dim: false,
    });
    expect(
      sessionStatusIndicator({ kind: "waiting_input", label: "Waiting", updatedAt: ts }, DARK_THEME),
    ).toEqual({
      dot: "◉",
      color: DARK_THEME.warning,
      label: "Waiting",
      dim: false,
    });
    expect(
      sessionStatusIndicator({ kind: "failed", label: "Failed", updatedAt: ts }, LIGHT_THEME),
    ).toEqual({
      dot: "●",
      color: LIGHT_THEME.error,
      label: "Failed",
      dim: false,
    });
  });
});
