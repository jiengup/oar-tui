import { phaseLabel, type AgentStatus, type RunningPhase } from "@botiverse/oar/observe";
import type { ProjectedTool, ProjectionContext, TranscriptItem } from "./transcript-rows.js";

export type TurnStatus = AgentStatus & {
  readonly label: string;
  readonly command?: string;
  readonly detail?: string;
  readonly stall?: string;
};

export function createTurnStatus(status: AgentStatus, context: ProjectionContext): {
  readonly observe: (item: TranscriptItem) => void;
  readonly endTurn: () => void;
  readonly current: () => TurnStatus;
} {
  const tools: ProjectedTool[] = [];
  const collect = (tool: ProjectedTool): void => {
    if (tool.part.result === "running") { tools.push(tool); }
  };
  const observe = (item: TranscriptItem): void => {
    if (status.kind === "idle" || item.subagentKey !== undefined) { return; }
    if (item.kind === "tool_block") {
      collect(item.tool);
    } else if (item.kind === "tool_group") {
      for (const part of item.parts) {
        if (part.kind === "tool") { collect(part); }
      }
    }
  };

  const current = (): TurnStatus => {
    if (status.kind === "idle") { return { ...status, label: "Idle" }; }
    const { phase, stop } = status;
    const tool = typeof phase === "object"
      ? tools.findLast((entry) => entry.part.callId === phase.callId)
      : (phase === "waiting_model" ? tools.at(-1) : undefined);
    const activePhase: RunningPhase = tool === undefined ? phase : {
      tool: tool.part.tool,
      callId: tool.part.callId,
      ...(tool.part.inputPartial === true ? { writing: true } : {}),
    };
    const command = stop === undefined && tool?.action.kind === "run_command" && tool.part.inputPartial !== true
      ? tool.action.command?.slice(0, 160).replaceAll(/\s+/gu, " ").trim()
      : undefined;
    const label = stop === undefined ? phaseLabel(activePhase, context.runtimeId ?? undefined) : "Stopping turn";
    const hasCommand = command !== undefined && command.length > 0;
    const detail = hasCommand
      ? (tools.length > 1 ? `${tools.length} active` : undefined)
      : (stop === undefined && tool !== undefined ? toolDetail(tool, tools.length, label) : undefined);
    const { stall } = context;
    return {
      ...status,
      label: hasCommand ? "running" : label,
      ...(hasCommand ? { command } : {}),
      ...(detail === undefined ? {} : { detail }),
      ...(stall?.sinceSeq === status.sinceSeq
        ? { stall: `Silent ${Math.max(1, Math.round(stall.silentForMs / 1000))}s (last: ${stall.lastRecordKind})` }
        : {}),
    };
  };
  return { observe, current, endTurn: (): void => { tools.length = 0; } };
}

function toolDetail(tool: ProjectedTool, count: number, label: string): string | undefined {
  const target = tool.action.description ?? tool.action.detail ?? tool.part.tool;
  const singleLine = target.slice(0, 160).replaceAll(/\s+/gu, " ").trim();
  if (count > 1) { return `${count} active · ${singleLine}`; }
  return label.includes(singleLine) ? undefined : singleLine;
}
