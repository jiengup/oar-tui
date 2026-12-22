import { useRenderer, useSelectionHandler } from "@opentui/solid";
import { createMemo, createSignal, onCleanup, onMount, Show, type JSX } from "solid-js";
import type { HostController, HostSnapshot } from "../host/index.js";
import { createTranscriptStore, projectTranscript, reconcileTranscriptStore } from "../projection/index.js";
import { ActiveDialogOverlay, type ActiveDialog, type ModelSelectionResult } from "./components/dialogs/index.js";
import { GlobalKeymapProvider, type KeymapMode } from "./keymap.js";
import { createClipboardController, createExitLatch, createInterruptLatch, type ExitLatch } from "./primitives/index.js";
import { HomeRoute, SessionRoute, type PromptComposerHandle, type ScrollBoxRenderable, type TranscriptSlotProps } from "./routes/index.js";
import { buildCommandPaletteItems, dispatchSlashCommand, type SlashCommandContext } from "./slash-commands.js";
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
  const [selectedModel, setSelectedModel] = createSignal<string | undefined>(props.initialModel);
  const [selectedEffort, setSelectedEffort] = createSignal<string | undefined>(props.initialEffort);
  const [selectedServiceTier, setSelectedServiceTier] = createSignal<string | undefined>();
  const [themeMode, setThemeMode] = createSignal<ThemeMode>(
    props.initialThemeMode ?? (renderer.themeMode === "light" ? "light" : "dark"),
  );
  const [activeDialog, setActiveDialog] = createSignal<ActiveDialog>(null);
  const [interruptArmed, setInterruptArmed] = createSignal(false);
  const [toast, setToast] = createSignal<string | null>(null);

  const keymapMode = (): KeymapMode => (activeDialog() === null ? "base" : "modal");
  const [transcriptStore, setTranscriptStore] = createTranscriptStore();
  reconcileTranscriptStore(transcriptStore, setTranscriptStore, projectTranscript(initialSnapshot.view, initialSnapshot));
  let composerHandle: PromptComposerHandle | null = null;
  let scrollbox: ScrollBoxRenderable | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  const showToast = (message: string, durationMs = 2500): void => {
    setToast(message);
    if (toastTimer !== null) { clearTimeout(toastTimer); }
    toastTimer = setTimeout(() => { toastTimer = null; setToast(null); }, durationMs);
  };
  const openDialog = (dialog: Exclude<ActiveDialog, null>): void => { composerHandle?.blur(); setActiveDialog(dialog); };
  const closeDialog = (): void => { setActiveDialog(null); if (route() === "home") { composerHandle?.focus(); } };
  const toggleTheme = (): void => {
    const next: ThemeMode = themeMode() === "dark" ? "light" : "dark";
    setThemeMode(next);
    showToast(`Theme: ${next}`);
  };

  const palette = createMemo(() => resolveTheme(themeMode()));
  const syntaxStyle = createMemo(() => {
    const style = createThemeSyntaxStyle(palette(), renderer);
    onCleanup(() => {
      try { style.destroy(); } catch { /* May already be destroyed by ExitLatch. */ }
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

  onMount(() => { void hydrate(); });
  onCleanup(() => {
    unsubscribeHost();
    interruptLatch.dispose();
    clipboard.dispose();
    uninstallSignals?.();
    if (toastTimer !== null) { clearTimeout(toastTimer); }
  });

  const slashContext: SlashCommandContext = {
    host: props.host,
    cwd: props.cwd,
    selectedRuntimeId,
    selectedModel,
    selectedEffort,
    selectedServiceTier,
    onRouteHome: () => { setRoute("home"); },
    onRouteSession: () => { setRoute("session"); },
    onOpenDialog: openDialog,
    onToggleTheme: toggleTheme,
    onExit: async (reason) => { await exitLatch.trigger(reason); },
    showToast,
  };

  const handleApplyModel = async (selection: ModelSelectionResult): Promise<void> => {
    setSelectedModel(selection.model);
    setSelectedEffort(selection.effort);
    setSelectedServiceTier(selection.serviceTier);
    const snap = snapshot();
    if (snap.mode === "live" && snap.capabilities?.canConfigure === true) {
      const outcome = await props.host.configureSession({
        model: selection.model,
        ...(selection.effort === undefined ? {} : { effort: selection.effort }),
        ...(selection.serviceTier === undefined ? {} : { serviceTier: selection.serviceTier }),
      });
      if (outcome !== null && outcome.kind === "accepted") {
        showToast(`Model updated: ${selection.model}`);
        return;
      }
    }
    showToast(`Model set for next session: ${selection.model}`);
  };

  const handleHomeSubmit = async (text: string): Promise<void> => {
    if (text.startsWith("/") && (await dispatchSlashCommand(text, slashContext))) { return; }
    await dispatchSlashCommand("/new", slashContext);
    await props.host.deliverInput(text);
  };
  const handleSessionSubmit = async (text: string): Promise<void> => {
    if (text.startsWith("/") && (await dispatchSlashCommand(text, slashContext))) { return; }
    await props.host.deliverInput(text);
  };
  const handleEditInput = async (inputId: string, text: string): Promise<void> => {
    const outcome = await props.host.withdrawInput(inputId);
    if (outcome !== null && outcome.kind === "accepted") {
      composerHandle?.setDraft(text);
      if (transcriptStore.pendingApprovals.length === 0 && transcriptStore.pendingQuestions.length === 0) {
        composerHandle?.focus();
      }
    }
  };

  return (
    <ThemeProvider value={{ palette, syntaxStyle }}>
      <GlobalKeymapProvider
        actions={{
          mode: keymapMode,
          onExit: () => { void exitLatch.trigger("ctrl_c"); },
          onEscape: () => { interruptLatch.pressEscape(); },
          onCommandPalette: () => { openDialog("command"); },
          onScrollPageUp: () => { scrollbox?.scrollBy(-10); },
          onScrollPageDown: () => { scrollbox?.scrollBy(10); },
        }}
      >
        <box width="100%" height="100%" minHeight={0}>
          <Show
            when={route() === "session"}
            fallback={
              <HomeRoute
                snapshot={snapshot()}
                cwd={props.cwd}
                selectedRuntimeId={selectedRuntimeId()}
                focused={keymapMode() === "base"}
                toast={toast()}
                onSelectRuntime={(id) => { setSelectedRuntimeId(id); }}
                onSubmitPrompt={handleHomeSubmit}
                onResumeSession={async (record) => {
                  setRoute("session");
                  await props.host.resumeStoredSession({ storedId: record.id });
                }}
                composerRef={(h) => { composerHandle = h; }}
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
              onWithdrawInput={async (id) => { await props.host.withdrawInput(id); }}
              onEditInput={handleEditInput}
              onStopTask={async (taskId) => { await props.host.stopSubagentTask(taskId); }}
              onAnswerApproval={props.host.answerApproval}
              onAnswerQuestion={props.host.answerQuestion}
              composerRef={(h) => { composerHandle = h; }}
              scrollboxRef={(el) => { scrollbox = el; }}
              {...(props.renderTranscript === undefined ? {} : { renderTranscript: props.renderTranscript })}
            />
          </Show>

          <Show when={activeDialog() !== null}>
            <ActiveDialogOverlay
              activeDialog={activeDialog()}
              host={props.host}
              snapshot={snapshot()}
              cwd={props.cwd}
              selectedRuntimeId={selectedRuntimeId()}
              selectedModel={selectedModel()}
              selectedEffort={selectedEffort()}
              selectedServiceTier={selectedServiceTier()}
              commandItems={buildCommandPaletteItems(slashContext)}
              onSelectRuntime={(id) => {
                setSelectedRuntimeId(id);
                showToast(`Runtime selected: ${id}`);
              }}
              onApplyModel={handleApplyModel}
              onResumeSession={async (record) => {
                setRoute("session");
                await props.host.resumeStoredSession({ storedId: record.id });
              }}
              onNewSession={async () => { await dispatchSlashCommand("/new", slashContext); }}
              onOpenLogin={() => { openDialog("login"); }}
              onCopyText={(text, label) => {
                clipboard.copy(text);
                showToast(`Copied ${label} to clipboard`, 1500);
              }}
              onClose={closeDialog}
            />
          </Show>
        </box>
      </GlobalKeymapProvider>
    </ThemeProvider>
  );
}
