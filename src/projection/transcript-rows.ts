import type { RawEvent } from "@botiverse/oar/browser";
import {
  appRequestText,
  approvalOf,
  classifyTool,
  failureText,
  groupToolActivity,
  initialSessionView,
  noticeText,
  noticeTone,
  tasksOf,
  toolActionLabel,
  toolGroupSummary,
  toolResultText,
  userQuestionOf,
  type ApprovalPrompt,
  type ConversationInput,
  type NoticeTone,
  type PendingRequest,
  type ReasoningPart,
  type SessionView,
  type StallInfo,
  type TaskMap,
  type TaskView,
  type ToolAction,
  type ToolPart,
  type UserQuestionPrompt,
  type ViewNotice,
  type ViewPart,
  type ViewSection,
} from "@botiverse/oar/observe";
import { createTurnStatus, type TurnStatus } from "./turn-status.js";

export interface ProjectionContext {
  readonly stall?: StallInfo | null;
  readonly runtimeId?: string | null;
  /** Prefer the host's incremental fold. Raw records are a replay fallback only. */
  readonly tasks?: TaskMap;
  readonly records?: readonly RawEvent[];
}

export interface ProjectedTool {
  readonly kind: "tool";
  readonly part: ToolPart;
  readonly action: ToolAction;
  readonly label: string;
  readonly output: string | undefined;
}

export interface TranscriptNotice {
  readonly kind: "notice";
  readonly text: string;
  readonly tone: NoticeTone;
  readonly reason?: string;
}

type ItemContent =
  | { readonly kind: "user"; readonly input: ConversationInput }
  | {
      readonly kind: "assistant_text";
      readonly text: string;
      readonly phase?: string;
      readonly messageId?: string;
    }
  | { readonly kind: "reasoning"; readonly collapsed: true; readonly parts: readonly ReasoningPart[] }
  | {
      readonly kind: "tool_group";
      readonly summary: string;
      readonly failed: number;
      readonly runningCallId: string | undefined;
      readonly parts: readonly (ProjectedTool | ReasoningPart)[];
    }
  | { readonly kind: "tool_block"; readonly tool: ProjectedTool }
  | { readonly kind: "subagent"; readonly sessionId: string; readonly agentPath: readonly string[] }
  | {
      readonly kind: "app_request";
      readonly requestId: string;
      readonly text: string;
      readonly answered: boolean;
      readonly cancelled: boolean;
    }
  | TranscriptNotice;

/** A child row links back to its section header, including after a lane switch. */
export type TranscriptItem = ItemContent & { readonly subagentKey?: string };

export type TranscriptRowKind = TranscriptItem["kind"];

export interface TranscriptRowDescriptor {
  readonly key: string;
  readonly kind: TranscriptRowKind;
}

export interface ProjectedTranscript {
  readonly rows: readonly TranscriptRowDescriptor[];
  readonly itemsByKey: Readonly<Record<string, TranscriptItem>>;
  readonly pendingApprovals: readonly (PendingRequest & { readonly prompt: ApprovalPrompt })[];
  readonly pendingQuestions: readonly (PendingRequest & { readonly prompt: UserQuestionPrompt })[];
  readonly pendingInputs: readonly ConversationInput[];
  readonly tasks: readonly TaskView[];
  readonly notices: readonly TranscriptNotice[];
  readonly status: TurnStatus;
}

function projectNotice(notice: ViewNotice): TranscriptNotice {
  return { kind: "notice", text: noticeText(notice), tone: noticeTone(notice) };
}

function toolState(part: ToolPart): "running" | "writing" | "failed" | "done" {
  if (part.result === "running") {
    return part.inputPartial === true ? "writing" : "running";
  }
  return part.result === "failed" ? "failed" : "done";
}

function projectTool(runtimeId: string, part: ToolPart): ProjectedTool {
  const action = classifyTool(runtimeId, part.tool, part.inputPartial === true ? undefined : part.input);
  return {
    kind: "tool",
    part,
    action,
    label: toolActionLabel(action.kind, toolState(part)),
    output: toolResultText(part.content) ?? part.output,
  };
}

function projectPart(part: ViewPart): TranscriptItem {
  switch (part.kind) {
    case "text":
      return { ...part, kind: "assistant_text" };
    case "notice":
      return projectNotice(part.notice);
    case "app_request":
      return {
        kind: part.kind,
        requestId: part.requestId,
        text: appRequestText(part.type, part.body) ?? part.type,
        answered: part.answered,
        cancelled: part.cancelled === true,
      };
    case "reasoning":
    case "tool":
      throw new Error("Expected groupToolActivity to group tools and reasoning");
    default: {
      const unexpected: never = part;
      throw new Error(`Unknown part: ${String(unexpected)}`);
    }
  }
}

type AppendPart = (index: number, item: TranscriptItem) => void;

// Split on block calls *before* grouping so neither counts nor running/failed
// state can leak across a shell command or edit.
function projectSection(section: ViewSection, runtimeId: string, append: AppendPart): void {
  let start = 0;
  function flush(end: number): void {
    if (start === end) {
      return;
    }
    for (const segment of groupToolActivity(runtimeId, section.parts.slice(start, end))) {
      const index = start + segment.index;
      if (segment.kind === "part") {
        append(index, projectPart(segment.part));
      } else if (segment.counts.length === 0) {
        const parts = segment.parts.filter((part) => part.kind === "reasoning");
        append(index, { kind: "reasoning", parts, collapsed: true });
      } else {
        append(index, {
          kind: "tool_group",
          summary: toolGroupSummary(segment.counts),
          failed: segment.failed,
          runningCallId: segment.running?.callId,
          parts: segment.parts.map((part) =>
            part.kind === "tool" ? projectTool(runtimeId, part) : part,
          ),
        });
      }
    }
  }
  for (const [index, part] of section.parts.entries()) {
    if (part.kind !== "tool") {
      continue;
    }
    const { kind } = classifyTool(runtimeId, part.tool);
    if (kind === "run_command" || kind === "edit_file" || part.fileChanges !== undefined) {
      flush(index);
      append(index, { kind: "tool_block", tool: projectTool(runtimeId, part) });
      start = index + 1;
    }
  }
  flush(section.parts.length);
}

function projectRequests(
  requests: readonly PendingRequest[],
): Pick<ProjectedTranscript, "pendingApprovals" | "pendingQuestions"> {
  const pendingApprovals: (PendingRequest & { readonly prompt: ApprovalPrompt })[] = [];
  const pendingQuestions: (PendingRequest & { readonly prompt: UserQuestionPrompt })[] = [];
  for (const request of requests) {
    const question = userQuestionOf(request.type, request.body);
    if (question !== null) {
      pendingQuestions.push({ ...request, prompt: question });
      continue;
    }
    const approval = approvalOf(request.type, request.body);
    if (approval !== null) {
      pendingApprovals.push({ ...request, prompt: approval });
    }
  }
  return { pendingApprovals, pendingQuestions };
}

export function projectTranscript(
  view: SessionView,
  context: ProjectionContext = {},
): ProjectedTranscript {
  const rows: TranscriptRowDescriptor[] = [];
  const itemsByKey: Record<string, TranscriptItem> = {};
  const notices: TranscriptNotice[] = [];
  const { runtimeId, tasks, records } = context;
  const { rootSessionId } = view;
  const status = createTurnStatus(view.status, context);

  for (const message of view.messages) {
    const append = (item: TranscriptItem, sectionIndex?: number, partIndex?: number): string => {
      // A lane can recur within a segment. Its message-local section and
      // part slots survive late results, named deltas and earlier turn removal.
      const key = JSON.stringify([
        rootSessionId,
        message.kind,
        message.id,
        sectionIndex,
        partIndex,
        item.kind,
      ]);
      rows.push({ key, kind: item.kind });
      itemsByKey[key] = item;
      if (message.kind !== "activity") { status.observe(key, item); }
      if (item.kind === "notice") {
        notices.push(item);
      }
      return key;
    };
    switch (message.kind) {
      case "input":
        append({ kind: "user", input: message.input });
        break;
      case "notice":
        append(projectNotice(message.notice));
        break;
      case "turn":
      case "activity":
        for (const [index, section] of message.sections.entries()) {
          const { sessionId, agentPath } = section;
          const child =
            agentPath.length > 0 || (rootSessionId !== undefined && sessionId !== rootSessionId);
          const subagentKey = child
            ? append({ kind: "subagent", sessionId, agentPath }, index)
            : undefined;
          projectSection(section, runtimeId ?? "", (partIndex, item) => {
            append(subagentKey === undefined ? item : { ...item, subagentKey }, index, partIndex);
          });
        }
        if (message.kind === "turn" && message.outcome !== undefined) {
          status.endTurn();
          if (message.outcome.kind === "aborted") {
            append({ kind: "notice", text: "Turn aborted", tone: "warning" });
          }
        }
        if (message.kind === "turn" && message.outcome?.kind === "failed") {
          const { outcome } = message;
          const credential = outcome.failure === "auth" ? outcome.credential : undefined;
          append({
            kind: "notice",
            text: failureText(outcome.failure, runtimeId ?? "Runtime", credential),
            reason: outcome.reason,
            tone: "danger",
          });
        }
        break;
    }
  }
  return {
    rows,
    itemsByKey,
    ...projectRequests(view.pendingRequests),
    pendingInputs: view.pendingInputs,
    tasks: tasks === undefined ? tasksOf(records ?? [], rootSessionId).value : [...tasks.values()],
    notices,
    status: status.current(),
  };
}

export function emptyProjectedTranscript(): ProjectedTranscript {
  return projectTranscript(initialSessionView());
}
