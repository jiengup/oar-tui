import type { Renderable } from "@opentui/core";
import type { TranscriptTheme } from "../../src/tui/components/transcript/index.js";

export const theme: TranscriptTheme = {
  fg: "#eeeeee",
  muted: "#aaaaaa",
  accent: "#00ddff",
  userBorder: "#ffcc00",
  toolBorder: "#4488ee",
  subagentBorder: "#aa88ff",
  surface: "#222222",
  diffAdded: "#22ff22",
  diffRemoved: "#ff3333",
  error: "#ee0000",
  warning: "#ffaa22",
  success: "#22ee22",
};

export function descendants(root: Renderable): Renderable[] {
  const result: Renderable[] = [];
  for (const child of root.getChildren()) {
    result.push(child, ...descendants(child));
  }
  return result;
}
