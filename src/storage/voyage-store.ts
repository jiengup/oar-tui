import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import path from "node:path";
import type { RawEvent, VoyageHeader, VoyageRecorder } from "@botiverse/oar";
import {
  initialSessionView,
  initialTaskState,
  reduceSessionView,
  reduceTaskState,
  type SessionView,
  type TaskMap,
} from "@botiverse/oar/observe";

export const VOYAGE_FORMAT = "oar-voyage/3";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRawEventLike(value: unknown): value is RawEvent {
  if (!isPlainRecord(value)) {
    return false;
  }
  const kind = value.kind;
  return (
    (kind === "frame" || kind === "request" || kind === "response") &&
    typeof value.seq === "number" &&
    typeof value.sessionId === "string" &&
    typeof value.receivedAt === "number"
  );
}

export function voyageFilePath(stateDir: string, sessionId: string, openIndex: number): string {
  return path.join(stateDir, "voyages", sessionId, `${String(openIndex)}.voyage.jsonl`);
}

export function openVoyageRecorder(filePath: string, header: VoyageHeader): VoyageRecorder {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const fd = openSync(filePath, "w");
  let closed = false;

  const writeLine = (payload: unknown): void => {
    writeSync(fd, `${JSON.stringify(payload)}\n`);
  };

  try {
    writeLine({
      kind: "header",
      format: VOYAGE_FORMAT,
      runtime: header.runtime,
      ...(header.model === undefined ? {} : { model: header.model }),
      ...(header.effort === undefined ? {} : { effort: header.effort }),
      ...(header.serviceTier === undefined ? {} : { serviceTier: header.serviceTier }),
      cwd: header.cwd,
      sessionId: header.sessionId,
      startedAt: header.startedAt,
      recorder: header.recorder,
    });
  } catch (error) {
    closed = true;
    closeSync(fd);
    throw error;
  }

  return {
    record(record: RawEvent): void {
      if (closed) {
        return;
      }
      writeLine({ kind: "record", record });
    },
    end(reason: string): void {
      if (closed) {
        return;
      }
      closed = true;
      try {
        writeLine({ kind: "end", at: Date.now(), reason });
      } finally {
        closeSync(fd);
      }
    },
  };
}

export interface ReplayedVoyage {
  readonly view: SessionView;
  readonly tasks: TaskMap;
}

export function replayVoyages(filePaths: readonly string[]): ReplayedVoyage {
  let view = initialSessionView();
  let taskState = initialTaskState();

  for (let openIndex = 0; openIndex < filePaths.length; openIndex += 1) {
    const filePath = filePaths[openIndex];
    if (filePath === undefined || !existsSync(filePath)) {
      continue;
    }
    const streamId = `open-${String(openIndex)}`;
    const content = readFileSync(filePath, "utf8");
    const lines = content.split("\n");
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line.length === 0) {
        continue;
      }
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(line);
      } catch {
        // Tolerate a truncated trailing line from an ungraceful process crash.
        continue;
      }
      if (!isPlainRecord(parsed) || parsed.kind !== "record") {
        continue;
      }
      const record = parsed.record;
      if (isRawEventLike(record)) {
        view = reduceSessionView(view, record, streamId);
        taskState = reduceTaskState(taskState, record);
      }
    }
  }

  return { view, tasks: taskState.tasks };
}
