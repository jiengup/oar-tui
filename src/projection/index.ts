export type TranscriptRowKind =
  | "user"
  | "assistant_text"
  | "reasoning"
  | "tool_group"
  | "tool_block"
  | "subagent"
  | "notice";

export interface TranscriptRowDescriptor {
  readonly key: string;
  readonly kind: TranscriptRowKind;
}

export interface ProjectedTranscript {
  readonly rows: readonly TranscriptRowDescriptor[];
}

export function emptyProjectedTranscript(): ProjectedTranscript {
  return { rows: [] };
}
