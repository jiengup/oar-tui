import path from "node:path";
import { mountOarTui } from "./tui/mount.js";

export interface ParsedCliArgs {
  readonly version: boolean;
  readonly help: boolean;
  readonly cwd: string;
  readonly runtimeId?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly resumeId?: string;
  readonly approvals?: "host" | "auto";
}

const HELP_USAGE = [
  "Usage: oar-tui [options]",
  "",
  "Options:",
  "  -r, --runtime <id>        Initial runtime id",
  "  --cwd <path>              Workspace directory (default: process.cwd())",
  "  --resume <sessionId>      Resume a stored local session",
  "  --model <id>              Initial model override",
  "  --effort <level>          Initial effort level override",
  "  --approvals <host|auto>   Approval policy (default: host)",
  "  -v, --version             Print version",
  "  -h, --help                Print help",
  "",
].join("\n");

function readFlagValue(argv: readonly string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("-")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

export function parseCliArgs(
  argv: readonly string[],
  defaultCwd: string = process.cwd(),
): ParsedCliArgs {
  let version = false;
  let help = false;
  let cwd = defaultCwd;
  let runtimeId: string | null = null;
  let model: string | null = null;
  let effort: string | null = null;
  let resumeId: string | null = null;
  let approvals: "host" | "auto" | null = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) {
      continue;
    }
    switch (arg) {
      case "-v":
      case "--version":
        version = true;
        break;
      case "-h":
      case "--help":
        help = true;
        break;
      case "-r":
      case "--runtime":
        runtimeId = readFlagValue(argv, i, arg);
        i += 1;
        break;
      case "--cwd":
        cwd = path.resolve(readFlagValue(argv, i, arg));
        i += 1;
        break;
      case "--resume":
        resumeId = readFlagValue(argv, i, arg);
        i += 1;
        break;
      case "--model":
        model = readFlagValue(argv, i, arg);
        i += 1;
        break;
      case "--effort":
        effort = readFlagValue(argv, i, arg);
        i += 1;
        break;
      case "--approvals": {
        const raw = readFlagValue(argv, i, arg);
        if (raw !== "host" && raw !== "auto") {
          throw new Error(`Invalid --approvals value "${raw}" (expected "host" or "auto")`);
        }
        approvals = raw;
        i += 1;
        break;
      }
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  return {
    version,
    help,
    cwd,
    ...(runtimeId === null ? {} : { runtimeId }),
    ...(model === null ? {} : { model }),
    ...(effort === null ? {} : { effort }),
    ...(resumeId === null ? {} : { resumeId }),
    ...(approvals === null ? {} : { approvals }),
  };
}

export async function runCli(argv: readonly string[]): Promise<void> {
  const parsed = parseCliArgs(argv);
  if (parsed.version) {
    process.stdout.write("oar-tui 0.1.0\n");
    return;
  }
  if (parsed.help) {
    process.stdout.write(HELP_USAGE);
    return;
  }

  await mountOarTui({
    cwd: parsed.cwd,
    ...(parsed.runtimeId === undefined ? {} : { runtimeId: parsed.runtimeId }),
    ...(parsed.model === undefined ? {} : { model: parsed.model }),
    ...(parsed.effort === undefined ? {} : { effort: parsed.effort }),
    ...(parsed.resumeId === undefined ? {} : { resumeId: parsed.resumeId }),
    ...(parsed.approvals === undefined ? {} : { approvals: parsed.approvals }),
  });
}
