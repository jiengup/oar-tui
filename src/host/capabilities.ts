import type {
  AttributionTier,
  Session,
  SessionOptions,
} from "@botiverse/oar";
import {
  installedSessionCapabilities,
  type AvailableInstallation,
  type Runtime,
  type SessionCapabilityDeclaration,
} from "@botiverse/oar/capabilities";
import type { ApprovalPolicy } from "../storage/index.js";

export interface OpenSessionRequest {
  readonly cwd: string;
  readonly model?: string;
  readonly effort?: string;
  readonly serviceTier?: string;
  readonly resume?: string;
  readonly approvalPolicy: ApprovalPolicy;
}

export interface EffectiveCapabilities {
  readonly canHostApprovals: boolean;
  readonly canHostQuestions: boolean;
  readonly canEndTurnProcessesOnAbort: boolean;
  readonly serviceTierSupported: boolean;
  readonly canSteer: boolean;
  readonly canWithdraw: boolean;
  readonly canCompact: boolean;
  readonly canStopTask: boolean;
  readonly canConfigure: boolean;
  readonly supportsImages: boolean;
  readonly attribution: AttributionTier | "unknown";
}

export function buildSessionOptions(
  runtime: Runtime,
  installation: AvailableInstallation,
  request: OpenSessionRequest,
): SessionOptions {
  const caps: SessionCapabilityDeclaration = installedSessionCapabilities(runtime, installation);
  const refused = caps.refusedSessionOptions ?? {};

  const attachHostApprovals =
    request.approvalPolicy === "host" && refused.approvals === undefined;
  const attachHostQuestions = refused.userQuestions === undefined;
  const attachEndTurnCleanup = refused.endTurnProcessesOnAbort === undefined;
  const attachServiceTier =
    request.serviceTier !== undefined && refused.serviceTier === undefined;

  return {
    cwd: request.cwd,
    ...(request.model === undefined ? {} : { model: request.model }),
    ...(request.effort === undefined ? {} : { effort: request.effort }),
    ...(attachServiceTier ? { serviceTier: request.serviceTier } : {}),
    ...(request.resume === undefined ? {} : { resume: request.resume }),
    ...(attachHostApprovals ? { approvals: "host" } : {}),
    ...(attachHostQuestions ? { userQuestions: "host" } : {}),
    ...(attachEndTurnCleanup ? { endTurnProcessesOnAbort: true } : {}),
  };
}

export function describeEffectiveCapabilities(
  runtime: Runtime,
  installation: AvailableInstallation,
  session?: Session,
): EffectiveCapabilities {
  const caps = installedSessionCapabilities(runtime, installation);
  const refused = caps.refusedSessionOptions ?? {};

  if (session !== undefined) {
    return {
      canHostApprovals: session.answerApproval !== undefined,
      canHostQuestions: session.answerQuestion !== undefined,
      canEndTurnProcessesOnAbort: refused.endTurnProcessesOnAbort === undefined,
      serviceTierSupported: refused.serviceTier === undefined,
      canSteer: session.steer !== undefined,
      canWithdraw: session.withdraw !== undefined,
      canCompact: session.compact !== undefined,
      canStopTask: session.stopTask !== undefined,
      canConfigure: session.configure !== undefined,
      supportsImages: session.capabilities.images,
      attribution: session.capabilities.attribution,
    };
  }

  return {
    canHostApprovals: refused.approvals === undefined,
    canHostQuestions: refused.userQuestions === undefined,
    canEndTurnProcessesOnAbort: refused.endTurnProcessesOnAbort === undefined,
    serviceTierSupported: refused.serviceTier === undefined,
    canSteer: caps.steer === true,
    canWithdraw: false,
    canCompact: caps.manualCompaction !== undefined,
    canStopTask: caps.stopTask === true,
    canConfigure: false,
    supportsImages: caps.images === true,
    attribution: "unknown",
  };
}
