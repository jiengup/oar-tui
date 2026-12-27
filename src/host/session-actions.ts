import type {
  AnswerApprovalOutcome,
  AnswerQuestionOutcome,
  ApprovalDecision,
  CompactionOutcome,
  ControlOutcome,
  DeliverResult,
  Session,
  SessionConfiguration,
  UserQuestionAnswer,
} from "@botiverse/oar";
import type { SessionIndexStore, StoredSessionRecord } from "../storage/index.js";
import { deriveTitleFromPrompt, type HostController, type HostSnapshot } from "./types.js";

export type SessionActionMethods = Pick<
  HostController,
  | "deliverInput"
  | "withdrawInput"
  | "abortTurn"
  | "compactSession"
  | "stopSubagentTask"
  | "configureSession"
  | "answerApproval"
  | "answerQuestion"
>;

export interface SessionActionContext {
  readonly getSession: () => Session | null;
  readonly hasReportedEffort: () => boolean;
  readonly getSnapshot: () => HostSnapshot;
  readonly store: SessionIndexStore;
  readonly emit: (patch: Partial<HostSnapshot>) => void;
}

export function createSessionActions(ctx: SessionActionContext): SessionActionMethods {
  return {
    deliverInput: async (text: string): Promise<DeliverResult> => {
      const session = ctx.getSession();
      if (session === null) {
        throw new Error("No live session is open.");
      }
      const record = ctx.getSnapshot().activeRecord;
      if (record !== null && record.title === "New session") {
        const updated: StoredSessionRecord = {
          ...record,
          title: deriveTitleFromPrompt(text),
          updatedAt: new Date().toISOString(),
        };
        ctx.store.upsertSession(updated);
        ctx.emit({ activeRecord: updated, sessions: ctx.store.listSessions() });
      }
      const result = await session.deliver(text);
      return result;
    },

    withdrawInput: async (inputId: string): Promise<ControlOutcome | null> => {
      const session = ctx.getSession();
      if (session?.withdraw === undefined) {
        return null;
      }
      const result = await session.withdraw(inputId);
      return result;
    },

    abortTurn: async (): Promise<ControlOutcome | null> => {
      const session = ctx.getSession();
      if (session === null) {
        return null;
      }
      const result = await session.abort();
      return result;
    },

    compactSession: async (): Promise<CompactionOutcome | null> => {
      const session = ctx.getSession();
      if (session?.compact === undefined) {
        return null;
      }
      const result = await session.compact();
      return result;
    },

    stopSubagentTask: async (taskId: string): Promise<ControlOutcome | null> => {
      const session = ctx.getSession();
      if (session?.stopTask === undefined) {
        return null;
      }
      const result = await session.stopTask(taskId);
      return result;
    },

    configureSession: async (config: SessionConfiguration): Promise<ControlOutcome | null> => {
      const session = ctx.getSession();
      if (session?.configure === undefined) {
        return null;
      }
      const outcome = await session.configure(config);
      const record = ctx.getSnapshot().activeRecord;
      if (outcome.kind === "accepted" && record !== null && ctx.getSession() === session) {
        const { effort: previousEffort, ...metadata } = record;
        const model = session.model().value;
        const serviceTier = session.serviceTier().value;
        const effort = session.effort().value ??
          (ctx.hasReportedEffort() || config.effort === null ? undefined : previousEffort);
        const updated: StoredSessionRecord = {
          ...metadata,
          ...(model === null ? {} : { model }),
          ...(effort === undefined ? {} : { effort }),
          ...(serviceTier === null ? {} : { serviceTier }),
          updatedAt: new Date().toISOString(),
        };
        ctx.store.upsertSession(updated);
        ctx.emit({ activeRecord: updated, sessions: ctx.store.listSessions() });
      }
      return outcome;
    },

    answerApproval: async (
      requestId: string,
      decision: ApprovalDecision,
    ): Promise<AnswerApprovalOutcome | null> => {
      const session = ctx.getSession();
      if (session?.answerApproval === undefined) {
        return null;
      }
      const result = await session.answerApproval(requestId, decision);
      return result;
    },

    answerQuestion: async (
      requestId: string,
      answer: UserQuestionAnswer,
    ): Promise<AnswerQuestionOutcome | null> => {
      const session = ctx.getSession();
      if (session?.answerQuestion === undefined) {
        return null;
      }
      const result = await session.answerQuestion(requestId, answer);
      return result;
    },
  };
}
