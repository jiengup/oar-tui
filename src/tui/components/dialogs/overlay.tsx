import { Match, Switch, type JSX } from "solid-js";
import type { HostController, HostSnapshot } from "../../../host/index.js";
import type { StoredSessionRecord } from "../../../storage/index.js";
import { CommandPaletteDialog, type CommandPaletteItem } from "./command-palette.js";
import { ModelDialog, type ModelSelectionResult } from "./model-dialog.js";
import { RuntimeLoginDialog } from "./runtime-login-dialog.js";
import { SessionDialog } from "./session-dialog.js";
import type { ActiveDialog } from "./index.js";

export interface ActiveDialogOverlayProps {
  readonly activeDialog: ActiveDialog;
  readonly host: HostController;
  readonly snapshot: HostSnapshot;
  readonly cwd: string;
  readonly selectedRuntimeId: string;
  readonly selectedModel?: string | undefined;
  readonly selectedEffort?: string | undefined;
  readonly selectedServiceTier?: string | undefined;
  readonly commandItems: readonly CommandPaletteItem[];
  readonly onSelectRuntime: (runtimeId: string) => void;
  readonly onApplyModel: (selection: ModelSelectionResult) => void | Promise<void>;
  readonly onResumeSession: (record: StoredSessionRecord) => void | Promise<void>;
  readonly onNewSession: () => void | Promise<void>;
  readonly onOpenLogin: () => void;
  readonly onCopyText: (text: string, label: string) => void;
  readonly onClose: () => void;
}

export function ActiveDialogOverlay(props: ActiveDialogOverlayProps): JSX.Element {
  return (
    <Switch>
      <Match when={props.activeDialog === "command"}>
        <CommandPaletteDialog items={props.commandItems} onClose={props.onClose} />
      </Match>
      <Match when={props.activeDialog === "model"}>
        <ModelDialog
          host={props.host}
          runtimeId={props.selectedRuntimeId}
          cwd={props.cwd}
          {...(props.selectedModel === undefined ? {} : { currentModel: props.selectedModel })}
          {...(props.selectedEffort === undefined ? {} : { currentEffort: props.selectedEffort })}
          {...(props.selectedServiceTier === undefined
            ? {}
            : { currentServiceTier: props.selectedServiceTier })}
          onApply={props.onApplyModel}
          onOpenLogin={props.onOpenLogin}
          onClose={props.onClose}
        />
      </Match>
      <Match when={props.activeDialog === "runtime" || props.activeDialog === "login"}>
        <RuntimeLoginDialog
          host={props.host}
          snapshot={props.snapshot}
          selectedRuntimeId={props.selectedRuntimeId}
          autoStartLogin={props.activeDialog === "login"}
          onSelectRuntime={props.onSelectRuntime}
          onCopyText={props.onCopyText}
          onClose={props.onClose}
        />
      </Match>
      <Match when={props.activeDialog === "sessions"}>
        <SessionDialog
          snapshot={props.snapshot}
          onResume={props.onResumeSession}
          onNewSession={props.onNewSession}
          onClose={props.onClose}
        />
      </Match>
    </Switch>
  );
}
