import type {
  Frame,
  RawEvent,
  RequestBody,
  RequestRecord,
  RuntimeEventBody,
  SessionView,
} from "@botiverse/oar/browser";
import { initialSessionView, reduceSessionView } from "@botiverse/oar/observe";

export function frame(seq: number, ...events: readonly RuntimeEventBody[]): Frame {
  return {
    kind: "frame",
    seq,
    receivedAt: seq,
    agentPath: [],
    sessionId: "root",
    body: { type: "fixture", native: {}, events },
  };
}

export function request(seq: number, body: RequestBody): RequestRecord {
  return {
    kind: "request",
    seq,
    receivedAt: seq,
    agentPath: [],
    sessionId: "root",
    id: `request-${seq}`,
    direction: body.kind === "native" ? "toApp" : "toRuntime",
    body,
  };
}

export function fold(...records: readonly RawEvent[]): SessionView {
  return records.reduce<SessionView>(
    (view, record) => reduceSessionView(view, record),
    initialSessionView("root"),
  );
}
