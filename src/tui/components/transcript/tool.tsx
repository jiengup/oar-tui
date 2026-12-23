import type { JSX } from "solid-js";
import type { ProjectedTool } from "../../../projection/index.js";
import type { TranscriptViewProps } from "./types.js";

function summary(tool: ProjectedTool): string {
  const { result, exitCode } = tool.part;
  const exit = exitCode === undefined ? "" : ` · exit ${exitCode === null ? "signal" : String(exitCode)}`;
  const target = tool.action.command ?? tool.action.paths?.join(", ") ?? tool.action.detail ?? tool.part.tool;
  return `${result}${exit} · ${target.slice(0, 160).replaceAll(/\s+/gu, " ")}`;
}

export function ToolCard(props: {
  readonly tool: ProjectedTool;
  readonly view: TranscriptViewProps;
}): JSX.Element {
  return (
    <text
      fg={props.tool.part.result === "failed" ? props.view.theme.error : props.view.theme.muted}
      height={1}
      wrapMode="none"
      truncate={true}
    >
      {summary(props.tool)}
    </text>
  );
}
