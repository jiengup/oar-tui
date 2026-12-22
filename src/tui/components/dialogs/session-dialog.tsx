import { useKeyboard } from "@opentui/solid";
import { createSignal, Show, type JSX } from "solid-js";
import type { HostSnapshot } from "../../../host/index.js";
import type { StoredSessionRecord } from "../../../storage/index.js";
import { DialogFrame } from "../../primitives/index.js";
import { useTheme } from "../../theme.js";
import { DialogList, handleListKey } from "./navigation.js";

export interface SessionDialogProps {
  readonly snapshot: HostSnapshot;
  readonly onResume: (record: StoredSessionRecord) => void | Promise<void>;
  readonly onNewSession: () => void | Promise<void>;
  readonly onBack: () => void;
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
    const index = Math.max(0, Math.min(selectedIndex(), list.length - 1));
    if (handleListKey(key, {
      length: list.length,
      index,
      move: (next) => { setSelectedIndex(next); },
      back: props.onBack,
      choose: () => {
        const target = list[index];
        if (target !== undefined) { resumeRecord(target); }
      },
    })) { return; }
    if (key.sequence === "n" && !key.ctrl && !key.meta) {
      key.preventDefault();
      props.onClose();
      void props.onNewSession();
    }
  });

  return (
    <DialogFrame
      title="Sessions"
      subtitle="↑↓/jk move · ←/h back · →/l/Enter resume · n new"
      onClose={props.onClose}
    >
      <Show
        when={sessions().length > 0}
        fallback={<text fg={palette().muted}>No stored sessions yet. Press n to start a new session.</text>}
      >
        <DialogList items={sessions()} index={selectedIndex()} rowHeight={2}>
          {(record, isSelected) => {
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
                <text height={1} truncate={true} fg={isSelected() ? palette().selectionFg : palette().fg}>
                  {formatSessionRow(record, isSelected(), isActive())}
                </text>
                <text height={1} truncate={true} fg={isSelected() ? palette().selectionFg : palette().muted}>
                  {`    ${record.cwd} · ${record.updatedAt}`}
                </text>
              </box>
            );
          }}
        </DialogList>
      </Show>
    </DialogFrame>
  );
}
