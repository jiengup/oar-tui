import type { HostController } from "../host/index.js";

export interface SlashCommandContext {
  readonly host: HostController;
  readonly cwd: string;
  readonly selectedRuntimeId: () => string;
  readonly initialModel?: string;
  readonly initialEffort?: string;
  readonly onRouteHome: () => void;
  readonly onRouteSession: () => void;
  readonly onExit: (reason: string) => Promise<void>;
  readonly showToast: (message: string, durationMs?: number) => void;
}

const HELP_TEXT =
  "Commands: /help · /new · /home · /abort · /compact · /quit (M4 adds /model /runtime /login /sessions)";

export async function dispatchSlashCommand(
  raw: string,
  ctx: SlashCommandContext,
): Promise<boolean> {
  const cmd = raw.split(/\s+/u, 1)[0]?.toLowerCase() ?? "";
  switch (cmd) {
    case "/quit":
    case "/exit":
      await ctx.onExit("user_quit");
      return true;
    case "/help":
      ctx.showToast(HELP_TEXT, 4000);
      return true;
    case "/home":
      ctx.onRouteHome();
      return true;
    case "/abort":
      await ctx.host.abortTurn();
      ctx.showToast("Abort requested");
      return true;
    case "/compact": {
      const outcome = await ctx.host.compactSession();
      ctx.showToast(
        outcome === null ? "Compaction is not supported by this session" : "Compaction requested",
      );
      return true;
    }
    case "/new": {
      const rtId = ctx.selectedRuntimeId();
      if (rtId.length === 0) {
        ctx.showToast("No runtime selected");
        return true;
      }
      await ctx.host.openNewSession({
        runtimeId: rtId,
        cwd: ctx.cwd,
        ...(ctx.initialModel === undefined ? {} : { model: ctx.initialModel }),
        ...(ctx.initialEffort === undefined ? {} : { effort: ctx.initialEffort }),
      });
      ctx.onRouteSession();
      return true;
    }
    case "/model":
    case "/runtime":
    case "/login":
    case "/sessions":
      ctx.showToast(`${cmd} interactive picker arrives in M4`);
      return true;
    default:
      return false;
  }
}
