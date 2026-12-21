import type { ScrollBoxRenderable, SyntaxStyle } from "@opentui/core";
import type { TranscriptItem, TranscriptStore } from "../../../projection/index.js";

export interface TranscriptTheme {
  readonly fg: string;
  readonly muted: string;
  readonly accent: string;
  readonly userBorder: string;
  readonly toolBorder: string;
  readonly subagentBorder: string;
  readonly surface: string;
  readonly diffAdded: string;
  readonly diffRemoved: string;
  readonly error: string;
  readonly warning: string;
  readonly success: string;
}

export interface TranscriptViewProps {
  readonly store: TranscriptStore;
  readonly theme: TranscriptTheme;
  readonly syntaxStyle: SyntaxStyle;
  readonly isStreaming?: boolean;
  readonly emptyHint?: string;
  readonly onStopTask?: (taskId: string) => void;
  readonly scrollboxRef?: (el: ScrollBoxRenderable) => void;
}

export type Item<K extends TranscriptItem["kind"]> = Extract<TranscriptItem, { kind: K }>;
