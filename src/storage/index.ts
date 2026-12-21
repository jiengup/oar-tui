export interface StoredSessionRecord {
  readonly id: string;
  readonly runtimeId: string;
  readonly nativeSessionId: string;
  readonly cwd: string;
  readonly title: string;
  readonly model?: string;
  readonly effort?: string;
  readonly serviceTier?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly voyageFiles: readonly string[];
}

export type ApprovalPolicy = "host" | "auto";

export interface UserPreferences {
  readonly defaultRuntimeId?: string;
  readonly approvalPolicy: ApprovalPolicy;
  readonly lastSessionId?: string;
}

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  approvalPolicy: "host",
};
