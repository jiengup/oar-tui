import { render } from "@opentui/solid";
import { createHostController } from "../host/index.js";
import { OarTuiApp } from "./app.js";
import { formatExitResumeNotice } from "./primitives/index.js";

export interface MountOarTuiOptions {
  readonly cwd: string;
  readonly runtimeId?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly resumeId?: string;
  readonly approvals?: "host" | "auto";
}

export async function mountOarTui(options: MountOarTuiOptions): Promise<void> {
  const host = createHostController();
  if (options.approvals !== undefined) {
    host.setApprovalPolicy(options.approvals);
  }
  await render(
    () => (
      <OarTuiApp
        host={host}
        cwd={options.cwd}
        {...(options.runtimeId === undefined ? {} : { initialRuntimeId: options.runtimeId })}
        {...(options.model === undefined ? {} : { initialModel: options.model })}
        {...(options.effort === undefined ? {} : { initialEffort: options.effort })}
        {...(options.resumeId === undefined ? {} : { initialResumeId: options.resumeId })}
        onExitComplete={(reason, activeSessionId) => {
          const notice = formatExitResumeNotice(reason, activeSessionId);
          if (notice !== null) {
            process.stdout.write(notice);
          }
          // Exit promptly once renderer teardown and host disposal have finished
          // so background runtime probes cannot hold the event loop open.
          process.exit(0);
        }}
      />
    ),
    { targetFps: 60, exitOnCtrlC: false },
  );
}
