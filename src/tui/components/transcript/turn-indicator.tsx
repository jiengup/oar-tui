import { TextAttributes } from "@opentui/core";
import { createSignal, onCleanup, onMount, Show, type JSX } from "solid-js";
import type { TranscriptViewProps } from "./types.js";

const FRAMES = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";

function Spinner(props: { readonly color: string }): JSX.Element {
  const [frame, setFrame] = createSignal(0);
  onMount(() => {
    const timer = setInterval(() => { setFrame((index) => (index + 1) % FRAMES.length); }, 100);
    onCleanup(() => { clearInterval(timer); });
  });
  return (
    <text width={1} height={1} flexShrink={0} selectable={false} fg={props.color}>
      {FRAMES.charAt(frame())}
    </text>
  );
}

export function TurnIndicator(props: { readonly view: TranscriptViewProps }): JSX.Element {
  const { view } = props;
  const { store } = view;
  const label = (): string => {
    const { status } = store;
    if (status.kind === "running" && status.stop !== undefined) { return status.label; }
    if (store.pendingApprovals.length > 0) { return "Waiting for approval"; }
    if (store.pendingQuestions.length > 0) { return "Waiting for your answer"; }
    return status.label;
  };
  return (
    <box paddingLeft={1} flexShrink={0}>
      <box flexDirection="row" gap={1} height={1}>
        <Spinner color={view.theme.accent} />
        <text fg={view.theme.accent} attributes={TextAttributes.BOLD} flexShrink={0} height={1} wrapMode="none" truncate={true}>{label()}</text>
        <Show when={label() === store.status.label && store.status.command}>
          {(command) => (
            <text fg={view.theme.fg} height={1} wrapMode="none" truncate={true}>{command()}</text>
          )}
        </Show>
        <Show when={label() === store.status.label && store.status.detail}>
          {(detail) => (
            <text fg={view.theme.muted} height={1} wrapMode="none" truncate={true}>{`· ${detail()}`}</text>
          )}
        </Show>
      </box>
      <Show when={store.status.stall}>
        {(stall) => <text fg={view.theme.warning} paddingLeft={2}>{stall()}</text>}
      </Show>
    </box>
  );
}
