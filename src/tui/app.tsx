import { useRenderer, useSelectionHandler } from "@opentui/solid";
import { batch, createEffect, createMemo, createSignal, onCleanup, onMount, Show, untrack, type JSX } from "solid-js";
import type { HostController, HostSnapshot } from "../host/index.js";
import { createTranscriptStore, projectTranscript, reconcileTranscriptStore } from "../projection/index.js";
import { ActiveDialogOverlay, type ActiveDialog, type ModelSelectionResult } from "./components/dialogs/index.js";
import { GlobalKeymapProvider, type KeymapMode } from "./keymap.js";
import { createDialogStack, createClipboardController, createExitLatch, createInterruptLatch, type ExitLatch } from "./primitives/index.js";
import { HomeRoute, SessionRoute, type PromptComposerHandle, type ScrollBoxRenderable, type TranscriptSlotProps } from "./routes/index.js";
import { buildCommandPaletteItems, buildSlashSuggestions, dispatchSlashCommand, type SlashCommandContext } from "./slash-commands.js";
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
  readonly onExitComplete?: (reason: string, activeSessionId?: string | null) => void;
  readonly onExitLatch?: (latch: ExitLatch) => void;
  readonly renderTranscript?: (slot: TranscriptSlotProps) => JSX.Element;
}

export interface AppShellProps { readonly title: string; readonly runtimeIds: readonly string[]; }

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
  const catalogRuntimes = props.host.catalog.list().map((rt) => ({ id: rt.id, name: rt.brand.name }));
  const storedDefaultRt = initialSnapshot.preferences.defaultRuntimeId;
  const initialRt = props.initialRuntimeId ?? (
    storedDefaultRt !== undefined && props.host.catalog.get(storedDefaultRt) !== undefined
      ? storedDefaultRt
      : props.host.catalog.ids()[0] ?? ""
  );
  const [selectedRuntimeId, setSelectedRuntimeId] = createSignal<string>(initialRt);
  const [selectedModel, setSelectedModel] = createSignal<string | undefined>(props.initialModel ?? initialSnapshot.preferences.defaultModel);
  const [selectedEffort, setSelectedEffort] = createSignal<string | undefined>(props.initialEffort ?? initialSnapshot.preferences.defaultEffort);
  const [selectedServiceTier, setSelectedServiceTier] = createSignal<string | undefined>();
  const selectRuntime = (id: string, announce = false): void => {
    const changed = id !== selectedRuntimeId();
    setSelectedRuntimeId(id);
    if (changed) {
      setSelectedModel(undefined); setSelectedEffort(undefined); setSelectedServiceTier(undefined);
      props.host.updatePreferences({ defaultRuntimeId: id, defaultModel: "", defaultEffort: "" });
    } else {
      props.host.updatePreferences({ defaultRuntimeId: id });
    }
    if (announce) { showToast(`Runtime selected: ${id}`); }
  };
  const [themeMode, setThemeMode] = createSignal<ThemeMode>(
    props.initialThemeMode ?? (renderer.themeMode === "light" ? "light" : "dark"),
  );
  const dialogs = createDialogStack<Exclude<ActiveDialog, null>>(
    () => { composerHandle?.blur(); },
    () => { if (route() === "home") { composerHandle?.focus(); } },
  );
  const [interruptArmed, setInterruptArmed] = createSignal(false);
  const [toast, setToast] = createSignal<string | null>(null);

  const keymapMode = (): KeymapMode => (dialogs.active() === null ? "base" : "modal");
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
  const toggleTheme = (): void => {
    const next: ThemeMode = themeMode() === "dark" ? "light" : "dark";
    setThemeMode(next);
    showToast(`Theme: ${next}`);
  };

  const palette = createMemo(() => resolveTheme(themeMode()));
  const syntaxStyle = createMemo(() => {
    const style = createThemeSyntaxStyle(palette(), renderer);
    onCleanup(() => { try { style.destroy(); } catch { /* May already be destroyed by ExitLatch. */ } });
    return style;
  });

  const clipboard = createClipboardController(renderer, { enableNativeCommand: props.enableNativeClipboard ?? true });
  const exitLatch = createExitLatch({
    renderer,
    getSyntaxStyle: () => syntaxStyle(),
    disposeClipboard: () => { clipboard.dispose(); },
    disposeHost: async (reason) => { await props.host.dispose(reason); },
    onExitComplete: (reason) => { props.onExitComplete?.(reason, snapshot().activeRecord?.id ?? null); },
  });
  props.onExitLatch?.(exitLatch);

  const interruptLatch = createInterruptLatch({
    isBusy: () => route() === "session" && snapshot().mode === "live" &&
      transcriptStore.status.kind === "running" && transcriptStore.status.stop === undefined,
    onArmedChange: (armed) => { setInterruptArmed(armed); },
    onAbort: () => { void dispatchSlashCommand("/abort", slashContext); },
  });

  useSelectionHandler((selection) => {
    const text = selection.getSelectedText();
    if (text.length > 0) { clipboard.copy(text); showToast("Copied selection to clipboard", 1500); }
  });

  const unsubscribeHost = props.host.subscribe((next) => {
    const previous = untrack(snapshot);
    const enteredSession = next.activeRecord !== null && (
      next.activeRecord !== previous.activeRecord || (next.mode === "resuming" && previous.mode !== "resuming")
    );
    batch(() => {
      setSnapshot(next);
      reconcileTranscriptStore(transcriptStore, setTranscriptStore, projectTranscript(next.view, next));
      if (enteredSession && route() === "home") { setRoute("session"); }
    });
    if (next.mode !== "live" || next.view.status.kind === "idle" || next.view.status.stop !== undefined) {
      interruptLatch.disarm();
    }
  });

  const uninstallSignals = props.installSignalHandlers === false ? undefined : exitLatch.installSignalHandlers();

  const resumeSession = async (storedId: string, overrideCwd?: string): Promise<void> => {
    try {
      await props.host.resumeStoredSession(overrideCwd === undefined ? { storedId } : { storedId, overrideCwd });
    } catch (error) {
      if (props.host.getSnapshot().activeRecord === null) { setRoute("home"); }
      if (props.host.getSnapshot().error === null) { showToast(error instanceof Error ? error.message : String(error), 3500); }
    }
  };
  const runTheme = async (): Promise<void> => {
    if (props.initialThemeMode !== undefined) { return; }
    const detected = await renderer.waitForThemeMode(200);
    if (detected === "light" || detected === "dark") { setThemeMode(detected); }
  };
  onMount(() => { void Promise.all([props.initialResumeId === undefined ? Promise.resolve() : resumeSession(props.initialResumeId, props.cwd), runTheme()]); });
  createEffect(() => { if (route() === "home") { onCleanup(props.host.watchSessionStatuses()); } });
  onCleanup(() => {
    unsubscribeHost(); interruptLatch.dispose(); clipboard.dispose(); uninstallSignals?.();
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
    onOpenDialog: dialogs.open,
    onToggleTheme: toggleTheme,
    onExit: async (reason) => { await exitLatch.trigger(reason); },
    showToast,
  };

  const commandItems = buildCommandPaletteItems(slashContext);
  const suggestions = buildSlashSuggestions(commandItems);

  const handleApplyModel = async (selection: ModelSelectionResult): Promise<void> => {
    setSelectedModel(selection.model);
    setSelectedEffort(selection.effort);
    setSelectedServiceTier(selection.serviceTier);
    props.host.updatePreferences({ defaultModel: selection.model, defaultEffort: selection.effort ?? "" });
    const snap = snapshot();
    if (snap.mode === "live" && snap.capabilities?.canConfigure === true) {
      const outcome = await props.host.configureSession({
        model: selection.model,
        ...(selection.effort === undefined ? {} : { effort: selection.effort }),
        ...(selection.serviceTier === undefined ? {} : { serviceTier: selection.serviceTier }),
      });
      if (outcome !== null && outcome.kind === "accepted") { showToast(`Model updated: ${selection.model}`); return; }
    }
    showToast(`Model set for next session: ${selection.model}`);
  };

  const handlePromptSubmit = async (text: string): Promise<void> => {
    if (text.startsWith("/") && (await dispatchSlashCommand(text, slashContext))) { return; }
    if (route() === "home") { await dispatchSlashCommand("/new", slashContext); }
    await props.host.deliverInput(text);
  };
  const hasPendingDock = (): boolean =>
    transcriptStore.pendingApprovals.length > 0 || transcriptStore.pendingQuestions.length > 0;
  const handleEditInput = async (inputId: string, text: string): Promise<void> => {
    const outcome = await props.host.withdrawInput(inputId);
    if (outcome !== null && outcome.kind === "accepted") {
      composerHandle?.setDraft(text);
      if (!hasPendingDock()) { composerHandle?.focus(); }
    }
  };

  return (
    <ThemeProvider value={{ palette, syntaxStyle }}>
      <GlobalKeymapProvider
        actions={{
          mode: keymapMode,
          onClearInput: () => { if (composerHandle !== null && composerHandle.getDraft().length > 0) { composerHandle.clear(); } },
          onExit: () => { void exitLatch.trigger("ctrl_d"); },
          onEscape: () => {
            if (route() !== "session" || interruptLatch.pressEscape() !== "ignored") { return; }
            if (snapshot().mode === "resuming" || hasPendingDock()) { return; }
            if (composerHandle?.getDraft() === "") { slashContext.onRouteHome(); }
          },
          onCommandPalette: () => { dialogs.open("command"); },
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
                runtimes={catalogRuntimes}
                selectedRuntimeId={selectedRuntimeId()}
                selectedModel={selectedModel()}
                selectedEffort={selectedEffort()}
                focused={keymapMode() === "base"}
                toast={toast()}
                onSelectRuntime={(id) => { selectRuntime(id); }}
                suggestions={suggestions}
                onSubmitPrompt={handlePromptSubmit}
                onResumeSession={async (record) => { await resumeSession(record.id); }}
                composerRef={(h) => { composerHandle = h; }}
              />
            }
          >
            <SessionRoute
              snapshot={snapshot()}
              store={transcriptStore}
              selectedRuntimeId={selectedRuntimeId()}
              selectedModel={selectedModel()}
              selectedEffort={selectedEffort()}
              focused={keymapMode() === "base"}
              interruptArmed={interruptArmed()}
              toast={toast()}
              suggestions={suggestions}
              onSubmitPrompt={handlePromptSubmit}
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

          <Show when={dialogs.active() !== null}>
            <ActiveDialogOverlay
              activeDialog={dialogs.active()}
              host={props.host}
              snapshot={snapshot()}
              cwd={props.cwd}
              selectedRuntimeId={selectedRuntimeId()}
              selectedModel={selectedModel()}
              selectedEffort={selectedEffort()}
              selectedServiceTier={selectedServiceTier()}
              commandItems={commandItems}
              onSelectRuntime={(id) => { selectRuntime(id, true); }}
              onApplyModel={handleApplyModel}
              onResumeSession={async (record) => { await resumeSession(record.id); }}
              onNewSession={async () => { await dispatchSlashCommand("/new", slashContext); }}
              onOpenLogin={() => { dialogs.open("login"); }}
              onCopyText={(text, label) => { clipboard.copy(text); showToast(`Copied ${label} to clipboard`, 1500); }}
              onBack={dialogs.back}
              onClose={dialogs.close}
            />
          </Show>
        </box>
      </GlobalKeymapProvider>
    </ThemeProvider>
  );
}
