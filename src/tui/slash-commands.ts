import type { HostController } from "../host/index.js";
import type { ActiveDialog, CommandPaletteItem } from "./components/dialogs/index.js";

export interface SlashCommandContext {
  readonly host: HostController;
  readonly cwd: string;
  readonly selectedRuntimeId: () => string;
  readonly selectedModel: () => string | undefined;
  readonly selectedEffort: () => string | undefined;
  readonly selectedServiceTier: () => string | undefined;
  readonly onRouteHome: () => void;
  readonly onRouteSession: () => void;
  readonly onOpenDialog: (dialog: Exclude<ActiveDialog, null>) => void;
  readonly onToggleTheme: () => void;
  readonly onExit: (reason: string) => Promise<void>;
  readonly showToast: (message: string, durationMs?: number) => void;
}

export function buildCommandPaletteItems(ctx: SlashCommandContext): readonly CommandPaletteItem[] {
  const runSlash = (cmd: string): (() => Promise<void>) => async (): Promise<void> => {
    await dispatchSlashCommand(cmd, ctx);
  };
  return [
    { id: "model", label: "/model", description: "Select model, reasoning effort, and tier", opensDialog: true, run: (): void => { ctx.onOpenDialog("model"); } },
    { id: "runtime", label: "/runtime", description: "Switch runtime or check availability", opensDialog: true, run: (): void => { ctx.onOpenDialog("runtime"); } },
    { id: "login", label: "/login", description: "Authenticate the active runtime", opensDialog: true, run: (): void => { ctx.onOpenDialog("login"); } },
    { id: "sessions", label: "/sessions", description: "Replay and resume a stored session", opensDialog: true, run: (): void => { ctx.onOpenDialog("sessions"); } },
    { id: "new", label: "/new", description: "Start a fresh session", run: runSlash("/new") },
    { id: "compact", label: "/compact", description: "Request context compaction", run: runSlash("/compact") },
    { id: "theme", label: "/theme", description: "Toggle dark / light theme", run: ctx.onToggleTheme },
    { id: "home", label: "/home", description: "Return to Home view", run: ctx.onRouteHome },
    { id: "abort", label: "/abort", description: "Abort the active turn", run: runSlash("/abort") },
    { id: "quit", label: "/quit", shortcut: "Ctrl+D", description: "Exit oar-tui cleanly", run: runSlash("/quit") },
  ];
}

export type SlashSuggestion = Pick<CommandPaletteItem, "label" | "description">;

export function buildSlashSuggestions(items: readonly CommandPaletteItem[]): readonly SlashSuggestion[] {
  return [
    ...items,
    { label: "/help", description: "Open the command palette" },
    { label: "/exit", description: "Exit oar-tui cleanly (alias for /quit)" },
  ];
}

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
      ctx.onOpenDialog("command");
      return true;
    case "/home":
      ctx.onRouteHome();
      return true;
    case "/theme":
      ctx.onToggleTheme();
      return true;
    case "/abort": {
      const status = ctx.host.getSnapshot().view.status;
      if (status.kind === "idle") {
        ctx.showToast("No active turn");
      } else if (status.stop === undefined) {
        const result = await ctx.host.abortTurn();
        if (result === null) { ctx.showToast("No live session"); }
        else if (result.kind === "rejected") { ctx.showToast(result.reason); }
      }
      return true;
    }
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
      const model = ctx.selectedModel();
      const effort = ctx.selectedEffort();
      const serviceTier = ctx.selectedServiceTier();
      await ctx.host.openNewSession({
        runtimeId: rtId,
        cwd: ctx.cwd,
        ...(model === undefined ? {} : { model }),
        ...(effort === undefined ? {} : { effort }),
        ...(serviceTier === undefined ? {} : { serviceTier }),
      });
      ctx.onRouteSession();
      return true;
    }
    case "/model":
      ctx.onOpenDialog("model");
      return true;
    case "/runtime":
      ctx.onOpenDialog("runtime");
      return true;
    case "/login":
      ctx.onOpenDialog("login");
      return true;
    case "/sessions":
      ctx.onOpenDialog("sessions");
      return true;
    default:
      return false;
  }
}
