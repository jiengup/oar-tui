import { spawn, type ChildProcess } from "node:child_process";
import type { CliRenderer } from "@opentui/core";

export interface ClipboardController {
  readonly copy: (text: string) => boolean;
  readonly dispose: () => void;
}

export interface ClipboardOptions {
  readonly enableNativeCommand?: boolean;
}

function nativeClipboardCommand(): readonly [string, readonly string[]] | null {
  if (process.platform === "darwin") {
    return ["pbcopy", []];
  }
  if (process.platform === "linux") {
    if (process.env.WAYLAND_DISPLAY !== undefined && process.env.WAYLAND_DISPLAY.length > 0) {
      return ["wl-copy", []];
    }
    return ["xclip", ["-selection", "clipboard"]];
  }
  return null;
}

export function createClipboardController(
  renderer: CliRenderer,
  options: ClipboardOptions = {},
): ClipboardController {
  const activeChildren = new Set<ChildProcess>();
  const enableNative = options.enableNativeCommand ?? true;

  const copy = (text: string): boolean => {
    if (text.length === 0) {
      return false;
    }

    const oscCopied = renderer.copyToClipboardOSC52(text);

    if (enableNative) {
      const cmd = nativeClipboardCommand();
      if (cmd !== null) {
        try {
          const [bin, args] = cmd;
          const child = spawn(bin, [...args], {
            stdio: ["pipe", "ignore", "ignore"],
          });
          activeChildren.add(child);
          const cleanup = (): void => {
            activeChildren.delete(child);
          };
          child.once("error", cleanup);
          child.once("exit", cleanup);
          child.stdin.on("error", cleanup);
          child.stdin.end(text);
          child.unref();
        } catch {
          // OSC 52 already attempted; native clipboard binary is optional.
        }
      }
    }

    return oscCopied;
  };

  const dispose = (): void => {
    for (const child of activeChildren) {
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore already-exited helper processes.
      }
    }
    activeChildren.clear();
  };

  return { copy, dispose };
}
