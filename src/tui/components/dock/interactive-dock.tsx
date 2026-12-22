import type {
  AnswerApprovalOutcome,
  AnswerQuestionOutcome,
  ApprovalDecision,
  UserQuestionAnswer,
} from "@botiverse/oar/browser";
import { Show, type JSX } from "solid-js";
import type { TranscriptStore } from "../../../projection/index.js";
import { ApprovalDock } from "./approval-dock.js";
import { QuestionDock } from "./question-dock.js";

export interface InteractiveDockProps {
  readonly pendingApprovals: TranscriptStore["pendingApprovals"];
  readonly pendingQuestions: TranscriptStore["pendingQuestions"];
  readonly focused: boolean;
  readonly onAnswerApproval?: (
    requestId: string,
    decision: ApprovalDecision,
  ) => Promise<AnswerApprovalOutcome | null>;
  readonly onAnswerQuestion?: (
    requestId: string,
    answer: UserQuestionAnswer,
  ) => Promise<AnswerQuestionOutcome | null>;
}

async function assertApprovalAnswered(
  send: InteractiveDockProps["onAnswerApproval"],
  requestId: string,
  decision: ApprovalDecision,
): Promise<void> {
  const outcome = send === undefined ? null : await send(requestId, decision);
  if (outcome === null) {
    throw new Error("Approval not supported by the active session.");
  }
  if (outcome.kind === "rejected") {
    throw new Error(outcome.reason);
  }
}

async function assertQuestionAnswered(
  send: InteractiveDockProps["onAnswerQuestion"],
  requestId: string,
  answer: UserQuestionAnswer,
): Promise<void> {
  const outcome = send === undefined ? null : await send(requestId, answer);
  if (outcome === null) {
    throw new Error("Questions not supported by the active session.");
  }
  if (outcome.kind === "rejected") {
    throw new Error(outcome.reason);
  }
}

/**
 * Renders at most one interactive dock at a time (approvals take priority over
 * questions) and converts unsupported/rejected host outcomes into thrown errors
 * so the underlying dock stays retryable.
 */
export function InteractiveDock(props: InteractiveDockProps): JSX.Element {
  return (
    <Show
      when={props.pendingApprovals.length > 0}
      fallback={
        <QuestionDock
          pendingQuestions={props.pendingQuestions}
          focused={props.focused}
          onAnswer={async (requestId, answer) => {
            await assertQuestionAnswered(props.onAnswerQuestion, requestId, answer);
          }}
        />
      }
    >
      <ApprovalDock
        pendingApprovals={props.pendingApprovals}
        focused={props.focused}
        onAnswer={async (requestId, decision) => {
          await assertApprovalAnswered(props.onAnswerApproval, requestId, decision);
        }}
      />
    </Show>
  );
}
