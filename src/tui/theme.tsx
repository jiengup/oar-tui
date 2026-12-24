import { RGBA, SyntaxStyle, type CliRenderer, type StyleDefinition } from "@opentui/core";
import { createContext, useContext, type Accessor, type JSX } from "solid-js";

export type ThemeMode = "dark" | "light";

export interface ThemePalette {
  readonly mode: ThemeMode;
  readonly bg: string;
  readonly fg: string;
  readonly muted: string;
  readonly accent: string;
  readonly border: string;
  readonly headerBg: string;
  readonly surface: string;
  readonly surfaceElevated: string;
  readonly inputBg: string;
  readonly inputFocusBg: string;
  readonly selectionBg: string;
  readonly selectionFg: string;
  readonly userBorder: string;
  readonly toolBorder: string;
  readonly subagentBorder: string;
  readonly diffAdded: string;
  readonly diffRemoved: string;
  readonly error: string;
  readonly warning: string;
  readonly success: string;
}

/** Raft brand yellow; the dark theme uses it directly, the light theme a deeper shade for contrast on white. */
export const RAFT_YELLOW = "#ffd43b";

export const DARK_THEME: ThemePalette = {
  mode: "dark",
  bg: "#111318",
  fg: "#e6edf3",
  muted: "#8b949e",
  accent: RAFT_YELLOW,
  border: "#30363d",
  headerBg: "#161b22",
  surface: "#161b22",
  surfaceElevated: "#1f2630",
  inputBg: "#161b22",
  inputFocusBg: "#1c222b",
  selectionBg: "#5c4813",
  selectionFg: "#ffffff",
  userBorder: RAFT_YELLOW,
  toolBorder: "#484f58",
  subagentBorder: "#a371f7",
  diffAdded: "#3fb950",
  diffRemoved: "#f85149",
  error: "#f85149",
  warning: "#f0883e",
  success: "#3fb950",
};

export const LIGHT_THEME: ThemePalette = {
  mode: "light",
  bg: "#ffffff",
  fg: "#1f2328",
  muted: "#59636e",
  accent: "#9a7200",
  border: "#d0d7de",
  headerBg: "#f6f8fa",
  surface: "#f6f8fa",
  surfaceElevated: "#eaeef2",
  inputBg: "#f6f8fa",
  inputFocusBg: "#ffffff",
  selectionBg: "#fff1b8",
  selectionFg: "#1f2328",
  userBorder: "#e0b000",
  toolBorder: "#afb8c1",
  subagentBorder: "#8250df",
  diffAdded: "#1a7f37",
  diffRemoved: "#cf222e",
  error: "#cf222e",
  warning: "#bc4c00",
  success: "#1a7f37",
};

export function resolveTheme(mode: ThemeMode | null | undefined): ThemePalette {
  return mode === "light" ? LIGHT_THEME : DARK_THEME;
}

export function createThemeSyntaxStyle(palette: ThemePalette, owner: CliRenderer): SyntaxStyle {
  const styles: Record<string, StyleDefinition> = {
    default: { fg: RGBA.fromHex(palette.fg) },
    "markup.heading": { fg: RGBA.fromHex(palette.accent), bold: true },
    "markup.heading.1": { fg: RGBA.fromHex(palette.accent), bold: true },
    "markup.heading.2": { fg: RGBA.fromHex(palette.accent), bold: true },
    "markup.heading.3": { fg: RGBA.fromHex(palette.fg), bold: true },
    "markup.strong": { fg: RGBA.fromHex(palette.fg), bold: true },
    "markup.italic": { fg: RGBA.fromHex(palette.fg), italic: true },
    "markup.raw": { fg: RGBA.fromHex(palette.warning) },
    "markup.raw.inline": { fg: RGBA.fromHex(palette.warning) },
    "markup.raw.block": { fg: RGBA.fromHex(palette.fg) },
    "markup.link": { fg: RGBA.fromHex(palette.accent), underline: true },
    "markup.link.url": { fg: RGBA.fromHex(palette.muted), underline: true },
    "markup.list": { fg: RGBA.fromHex(palette.accent) },
    "markup.quote": { fg: RGBA.fromHex(palette.muted), italic: true },
    "diff.plus": { fg: RGBA.fromHex(palette.diffAdded) },
    "diff.minus": { fg: RGBA.fromHex(palette.diffRemoved) },
    keyword: { fg: RGBA.fromHex(palette.subagentBorder) },
    string: { fg: RGBA.fromHex(palette.success) },
    comment: { fg: RGBA.fromHex(palette.muted), italic: true },
    number: { fg: RGBA.fromHex(palette.warning) },
    function: { fg: RGBA.fromHex(palette.accent) },
    type: { fg: RGBA.fromHex(palette.warning) },
  };
  return SyntaxStyle.fromStyles(styles, owner.nativeScene);
}

export interface ThemeContextValue {
  readonly palette: Accessor<ThemePalette>;
  readonly syntaxStyle: Accessor<SyntaxStyle>;
}

const ThemeContext = createContext<ThemeContextValue>();

export interface ThemeProviderProps {
  readonly value: ThemeContextValue;
  readonly children: JSX.Element;
}

export function ThemeProvider(props: ThemeProviderProps): JSX.Element {
  return <ThemeContext.Provider value={props.value}>{props.children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (ctx === undefined) {
    throw new Error("useTheme must be called inside ThemeProvider");
  }
  return ctx;
}
