export interface ExitLatchRenderer {
  readonly isDestroyed: boolean;
  readonly destroy: () => void;
  readonly closed: Promise<void>;
}

export interface DestroyableHandle {
  readonly destroy: () => void;
}

export interface ExitLatchDeps {
  readonly renderer: ExitLatchRenderer;
  readonly getSyntaxStyle?: () => DestroyableHandle | null | undefined;
  readonly disposeClipboard?: () => void;
  readonly disposeHost: (reason: string) => Promise<void>;
  readonly onExitComplete?: (reason: string) => void;
}

export interface ExitLatch {
  readonly isExiting: () => boolean;
  readonly trigger: (reason: string) => Promise<void>;
  readonly installSignalHandlers: () => () => void;
}

export function createExitLatch(deps: ExitLatchDeps): ExitLatch {
  let exitPromise: Promise<void> | null = null;

  const runShutdown = async (reason: string): Promise<void> => {
    try {
      const style = deps.getSyntaxStyle?.();
      style?.destroy();
    } catch {
      // Best-effort cleanup of native SyntaxStyle handle.
    }

    try {
      if (!deps.renderer.isDestroyed) {
        deps.renderer.destroy();
      }
      await deps.renderer.closed;
    } catch {
      // Renderer may already be closed during forced termination.
    }

    try {
      deps.disposeClipboard?.();
    } catch {
      // Ignore clipboard cleanup failures on exit.
    }

    try {
      await deps.disposeHost(reason);
    } finally {
      deps.onExitComplete?.(reason);
    }
  };

  const trigger = async (reason: string): Promise<void> => {
    exitPromise ??= runShutdown(reason);
    await exitPromise;
  };

  const onSigInt = (): void => {
    void trigger("SIGINT");
  };
  const onSigTerm = (): void => {
    void trigger("SIGTERM");
  };
  const onSigHup = (): void => {
    void trigger("SIGHUP");
  };

  const installSignalHandlers = (): (() => void) => {
    process.on("SIGINT", onSigInt);
    process.on("SIGTERM", onSigTerm);
    process.on("SIGHUP", onSigHup);

    return () => {
      process.off("SIGINT", onSigInt);
      process.off("SIGTERM", onSigTerm);
      process.off("SIGHUP", onSigHup);
    };
  };

  return {
    isExiting: () => exitPromise !== null,
    trigger,
    installSignalHandlers,
  };
}

export function formatResumeCommand(sessionId: string): string {
  return `oar-tui --resume ${sessionId}`;
}

export function formatExitResumeNotice(
  reason: string,
  sessionId: string | null | undefined,
): string | null {
  if (sessionId === null || sessionId === undefined || sessionId.length === 0) {
    return null;
  }
  if (reason !== "user_quit" && reason !== "ctrl_d") {
    return null;
  }
  return `\nTo resume this session, run:\n  ${formatResumeCommand(sessionId)}\n`;
}
