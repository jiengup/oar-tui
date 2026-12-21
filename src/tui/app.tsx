import type { ScrollBoxRenderable } from "@opentui/core";
import { useRenderer, useSelectionHandler } from "@opentui/solid";
import { createMemo, createSignal, onCleanup, onMount, Show, type JSX } from "solid-js";
import type { HostController, HostSnapshot } from "../host/index.js";
import {
  createTranscriptStore,
  projectTranscript,
  reconcileTranscriptStore,
} from "../projection/index.js";
import { GlobalKeymapProvider, type KeymapMode } from "./keymap.js";
import {
  createClipboardController,
  createExitLatch,
  createInterruptLatch,
  type ExitLatch,
} from "./primitives/index.js";
import {
  HomeRoute,
  SessionRoute,
  type PromptComposerHandle,
  type TranscriptSlotProps,
} from "./routes/index.js";
import { dispatchSlashCommand } from "./slash-commands.js";
import { createThemeSyntaxStyle, resolveTheme, ThemeProvider, type ThemeMode } from "./theme.js";

export type TuiRoute = "home" | "session";

export interface OarTuiAppProps {
  readonly host: HostController;
  readonly cwd: string;
  readonly initialRuntimeId?: string;
  readonly initialModel?: string;
  readonly initialEffort?: string;
  readonly initialResumeId?: string;
  readonly initialThemeMode?: ThemeMode;
  readonly enableNativeClipboard?: boolean;
  readonly installSignalHandlers?: boolean;
  readonly onExitComplete?: (reason: string) => void;
  readonly onExitLatch?: (latch: ExitLatch) => void;
  readonly renderTranscript?: (slot: TranscriptSlotProps) => JSX.Element;
}

export interface AppShellProps {
  readonly title: string;
  readonly runtimeIds: readonly string[];
}

export function AppShell(props: AppShellProps): JSX.Element {
  return (
    <box flexDirection="column" width="100%" height="100%" padding={1}>
      <text>{props.title}</text>
      <text>{`Runtimes: ${props.runtimeIds.join(", ")}`}</text>
    </box>
  );
}

export function OarTuiApp(props: OarTuiAppProps): JSX.Element {
  const renderer = useRenderer();
  const initialSnapshot = props.host.getSnapshot();
  const [snapshot, setSnapshot] = createSignal<HostSnapshot>(initialSnapshot);
  const [route, setRoute] = createSignal<TuiRoute>(
    initialSnapshot.activeRecord !== null || props.initialResumeId !== undefined ? "session" : "home",
  );
  const [selectedRuntimeId, setSelectedRuntimeId] = createSignal<string>(
    props.initialRuntimeId ?? initialSnapshot.preferences.defaultRuntimeId ?? props.host.catalog.ids()[0] ?? "",
  );
  const [themeMode, setThemeMode] = createSignal<ThemeMode>(
    props.initialThemeMode ?? (renderer.themeMode === "light" ? "light" : "dark"),
  );
  const [keymapMode] = createSignal<KeymapMode>("base");
  const [interruptArmed, setInterruptArmed] = createSignal(false);
  const [toast, setToast] = createSignal<string | null>(null);

  const [transcriptStore, setTranscriptStore] = createTranscriptStore();
  reconcileTranscriptStore(transcriptStore, setTranscriptStore, projectTranscript(initialSnapshot.view, initialSnapshot));
  let composerHandle: PromptComposerHandle | null = null;
  let scrollbox: ScrollBoxRenderable | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  const showToast = (message: string, durationMs = 2500): void => {
    setToast(message);
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(() => {
      toastTimer = null;
      setToast(null);
    }, durationMs);
  };

  const palette = createMemo(() => resolveTheme(themeMode()));
  const syntaxStyle = createMemo(() => {
    const style = createThemeSyntaxStyle(palette(), renderer);
    onCleanup(() => {
      try {
        style.destroy();
      } catch {
        // May already be destroyed by ExitLatch.
      }
    });
    return style;
  });

  const clipboard = createClipboardController(renderer, { enableNativeCommand: props.enableNativeClipboard ?? true });
  const exitLatch = createExitLatch({
    renderer,
    getSyntaxStyle: () => syntaxStyle(),
    disposeClipboard: () => { clipboard.dispose(); },
    disposeHost: async (reason) => { await props.host.dispose(reason); },
    ...(props.onExitComplete === undefined ? {} : { onExitComplete: props.onExitComplete }),
  });
  props.onExitLatch?.(exitLatch);

  const interruptLatch = createInterruptLatch({
    isBusy: () => route() === "session" && transcriptStore.status.kind !== "idle",
    onArmedChange: (armed) => { setInterruptArmed(armed); },
    onAbort: () => {
      showToast("Aborting turn...");
      void props.host.abortTurn();
    },
  });

  useSelectionHandler((selection) => {
    const text = selection.getSelectedText();
    if (text.length > 0) {
      clipboard.copy(text);
      showToast("Copied selection to clipboard", 1500);
    }
  });

  const unsubscribeHost = props.host.subscribe((next) => {
    setSnapshot(next);
    reconcileTranscriptStore(transcriptStore, setTranscriptStore, projectTranscript(next.view, next));
    if (next.activeRecord !== null && route() === "home") {
      setRoute("session");
    }
    if (transcriptStore.status.kind === "idle") {
      interruptLatch.disarm();
    }
  });

  const uninstallSignals = props.installSignalHandlers === false ? undefined : exitLatch.installSignalHandlers();

  const hydrate = async (): Promise<void> => {
    if (props.initialThemeMode === undefined) {
      const detected = await renderer.waitForThemeMode(200);
      if (detected === "light" || detected === "dark") {
        setThemeMode(detected);
      }
    }
    const probed = await props.host.probeRuntimes();
    if (selectedRuntimeId().length === 0 && probed[0] !== undefined) {
      setSelectedRuntimeId(probed[0].id);
    }
    if (props.initialResumeId !== undefined) {
      await props.host.resumeStoredSession({ storedId: props.initialResumeId, overrideCwd: props.cwd });
    }
  };

  onMount(() => {
    void hydrate();
  });

  onCleanup(() => {
    unsubscribeHost();
    interruptLatch.dispose();
    clipboard.dispose();
    uninstallSignals?.();
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
    }
  });

  const handleSlash = async (raw: string): Promise<boolean> => {
    const handled = await dispatchSlashCommand(raw, {
      host: props.host,
      cwd: props.cwd,
      selectedRuntimeId,
      ...(props.initialModel === undefined ? {} : { initialModel: props.initialModel }),
      ...(props.initialEffort === undefined ? {} : { initialEffort: props.initialEffort }),
      onRouteHome: () => {
        setRoute("home");
      },
      onRouteSession: () => {
        setRoute("session");
      },
      onExit: async (reason) => {
        await exitLatch.trigger(reason);
      },
      showToast,
    });
    return handled;
  };

  const handleHomeSubmit = async (text: string): Promise<void> => {
    if (text.startsWith("/") && (await handleSlash(text))) {
      return;
    }
    const rtId = selectedRuntimeId();
    if (rtId.length === 0) {
      showToast("No runtime available");
      return;
    }
    await props.host.openNewSession({
      runtimeId: rtId,
      cwd: props.cwd,
      ...(props.initialModel === undefined ? {} : { model: props.initialModel }),
      ...(props.initialEffort === undefined ? {} : { effort: props.initialEffort }),
    });
    setRoute("session");
    await props.host.deliverInput(text);
  };

  const handleSessionSubmit = async (text: string): Promise<void> => {
    if (text.startsWith("/") && (await handleSlash(text))) {
      return;
    }
    await props.host.deliverInput(text);
  };

  const handleEditInput = async (inputId: string, text: string): Promise<void> => {
    const outcome = await props.host.withdrawInput(inputId);
    if (outcome !== null && outcome.kind === "accepted") {
      composerHandle?.setDraft(text);
      composerHandle?.focus();
    }
  };

  return (
    <ThemeProvider value={{ palette, syntaxStyle }}>
      <GlobalKeymapProvider
        actions={{
          mode: keymapMode,
          onExit: () => { void exitLatch.trigger("ctrl_c"); },
          onEscape: () => { interruptLatch.pressEscape(); },
          onCommandPalette: () => { showToast("Command palette arrives in M4 (try /help)"); },
          onScrollPageUp: () => { scrollbox?.scrollBy(-10); },
          onScrollPageDown: () => { scrollbox?.scrollBy(10); },
        }}
      >
        <Show
          when={route() === "session"}
          fallback={
            <HomeRoute
              snapshot={snapshot()}
              cwd={props.cwd}
              selectedRuntimeId={selectedRuntimeId()}
              focused={keymapMode() === "base"}
              toast={toast()}
              onSelectRuntime={(id) => {
                setSelectedRuntimeId(id);
              }}
              onSubmitPrompt={handleHomeSubmit}
              onResumeSession={async (record) => {
                setRoute("session");
                await props.host.resumeStoredSession({ storedId: record.id });
              }}
              composerRef={(h) => {
                composerHandle = h;
              }}
            />
          }
        >
          <SessionRoute
            snapshot={snapshot()}
            store={transcriptStore}
            focused={keymapMode() === "base"}
            interruptArmed={interruptArmed()}
            toast={toast()}
            onSubmitPrompt={handleSessionSubmit}
            onWithdrawInput={async (id) => {
              await props.host.withdrawInput(id);
            }}
            onEditInput={handleEditInput}
            onStopTask={async (taskId) => {
              await props.host.stopSubagentTask(taskId);
            }}
            composerRef={(h) => {
              composerHandle = h;
            }}
            scrollboxRef={(el) => {
              scrollbox = el;
            }}
            {...(props.renderTranscript === undefined ? {} : { renderTranscript: props.renderTranscript })}
          />
        </Show>
      </GlobalKeymapProvider>
    </ThemeProvider>
  );
}
