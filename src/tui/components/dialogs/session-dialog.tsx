import { useKeyboard } from "@opentui/solid";
import { createSignal, For, Show, type JSX } from "solid-js";
import type { HostSnapshot } from "../../../host/index.js";
import type { StoredSessionRecord } from "../../../storage/index.js";
import { DialogFrame } from "../../primitives/index.js";
import { useTheme } from "../../theme.js";

export interface SessionDialogProps {
  readonly snapshot: HostSnapshot;
  readonly onResume: (record: StoredSessionRecord) => void | Promise<void>;
  readonly onNewSession: () => void | Promise<void>;
  readonly onClose: () => void;
}

function formatSessionRow(record: StoredSessionRecord, isSelected: boolean, isActive: boolean): string {
  const prefix = isSelected ? "▸ " : "  ";
  const active = isActive ? " *" : "";
  const model = record.model === undefined ? "" : ` · ${record.model}`;
  return `${prefix}[${record.runtimeId}${model}] ${record.title}${active}`;
}

export function SessionDialog(props: SessionDialogProps): JSX.Element {
  const { palette } = useTheme();
  const [selectedIndex, setSelectedIndex] = createSignal(0);

  const sessions = (): readonly StoredSessionRecord[] => props.snapshot.sessions;

  const resumeRecord = (record: StoredSessionRecord): void => {
    props.onClose();
    void props.onResume(record);
  };

  useKeyboard((key) => {
    const list = sessions();
    if (key.name === "down" && list.length > 0) {
      key.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % list.length);
      return;
    }
    if (key.name === "up" && list.length > 0) {
      key.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + list.length) % list.length);
      return;
    }
    if ((key.name === "return" || key.name === "enter") && list.length > 0) {
      key.preventDefault();
      const target = list[Math.min(selectedIndex(), list.length - 1)];
      if (target !== undefined) {
        resumeRecord(target);
      }
      return;
    }
    if (key.sequence === "n" && !key.ctrl && !key.meta) {
      key.preventDefault();
      props.onClose();
      void props.onNewSession();
    }
  });

  return (
    <DialogFrame
      title="Sessions"
      subtitle="Up/Down + Enter to replay & resume · Press n for new session"
      onClose={props.onClose}
    >
      <Show
        when={sessions().length > 0}
        fallback={<text fg={palette().muted}>No stored sessions yet. Press n to start a new session.</text>}
      >
        <box flexDirection="column">
          <For each={sessions()}>
            {(record, idx) => {
              const isSelected = (): boolean => idx() === selectedIndex();
              const isActive = (): boolean => record.id === props.snapshot.activeRecord?.id;
              return (
                <box
                  flexDirection="column"
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={isSelected() ? palette().selectionBg : palette().surfaceElevated}
                  onMouseUp={() => {
                    resumeRecord(record);
                  }}
                >
                  <text fg={isSelected() ? palette().selectionFg : palette().fg}>
                    {formatSessionRow(record, isSelected(), isActive())}
                  </text>
                  <text fg={isSelected() ? palette().selectionFg : palette().muted}>
                    {`    ${record.cwd} · ${record.updatedAt}`}
                  </text>
                </box>
              );
            }}
          </For>
        </box>
      </Show>
    </DialogFrame>
  );
}
