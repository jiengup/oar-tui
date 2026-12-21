import { For, Index, Show, createMemo, type JSX } from "solid-js";
import type { ProjectedTool } from "../../../projection/index.js";
import { inputPatches, splitPatches } from "./patches.js";
import type { TranscriptViewProps } from "./types.js";

interface ToolProps {
  readonly tool: ProjectedTool;
  readonly view: TranscriptViewProps;
}

function command(tool: ProjectedTool): string {
  if (tool.action.kind === "run_command") {
    return `$ ${tool.action.command ?? tool.action.detail ?? tool.part.input ?? tool.part.tool}`;
  }
  const paths = tool.action.paths?.join(", ");
  return `${tool.label} · ${paths ?? tool.action.detail ?? tool.part.tool}`;
}

function status(tool: ProjectedTool): string {
  const { result, exitCode } = tool.part;
  if (exitCode === undefined) {
    return result;
  }
  return `${result} · exit ${exitCode === null ? "signal" : String(exitCode)}`;
}

export function ToolCard(props: ToolProps): JSX.Element {
  const { tool, view } = props;
  const fromInput = createMemo(() =>
    tool.part.inputPartial === true ||
    (tool.action.kind !== "edit_file" && tool.part.fileChanges === undefined)
      ? []
      : inputPatches(tool.part.input),
  );
  const fromOutput = createMemo(() => splitPatches(tool.output ?? ""));
  const patches = createMemo(() => (fromOutput().length > 0 ? fromOutput() : fromInput()));
  const color = (): string => {
    switch (tool.part.result) {
      case "failed":
        return view.theme.error;
      case "ok":
        return view.theme.success;
      case "running":
        return view.theme.accent;
      case "ended":
        return view.theme.muted;
      default: {
        const unexpected: never = tool.part.result;
        return unexpected;
      }
    }
  };
  return (
    <box
      border={["left"]}
      borderColor={view.theme.toolBorder}
      backgroundColor={view.theme.surface}
      paddingX={1}
    >
      <text fg={view.theme.fg}>{command(tool)}</text>
      <Show when={patches().length === 0 && tool.action.paths === undefined}>
        <For each={tool.part.fileChanges}>
          {(file) => <text fg={view.theme.muted}>{`${file.kind} · ${file.path}`}</text>}
        </For>
      </Show>
      <Show when={fromOutput().length === 0 && (tool.output?.length ?? 0) > 0}>
        <text fg={view.theme.muted}>{tool.output}</text>
      </Show>
      <Index each={patches()}>
        {(patch) => (
          <box>
            <Show when={patch().before}>
              <text fg={view.theme.muted}>{patch().before}</text>
            </Show>
            <text fg={view.theme.accent}>{patch().file}</text>
            <diff
              view="unified"
              wrapMode="char"
              syntaxStyle={view.syntaxStyle}
              fg={view.theme.fg}
              addedSignColor={view.theme.diffAdded}
              removedSignColor={view.theme.diffRemoved}
              diff={patch().diff}
            />
            <Show when={patch().after}>
              <text fg={view.theme.muted}>{patch().after}</text>
            </Show>
          </box>
        )}
      </Index>
      <text fg={color()}>{status(tool)}</text>
    </box>
  );
}
