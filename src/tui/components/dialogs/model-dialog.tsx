import type { ListModelsResult, ModelEntry } from "@botiverse/oar";
import { useKeyboard } from "@opentui/solid";
import { batch, createMemo, createSignal, onMount, Show, type JSX } from "solid-js";
import type { HostController } from "../../../host/index.js";
import { DialogFrame } from "../../primitives/index.js";
import { useTheme } from "../../theme.js";
import { DialogList, handleListKey } from "./navigation.js";

export interface ModelSelectionResult {
  readonly model: string;
  readonly effort?: string;
  readonly serviceTier?: string;
}

export interface ModelDialogProps {
  readonly host: HostController;
  readonly runtimeId: string;
  readonly cwd: string;
  readonly currentModel?: string;
  readonly currentEffort?: string;
  readonly currentServiceTier?: string;
  readonly onApply: (selection: ModelSelectionResult) => void | Promise<void>;
  readonly onOpenLogin: () => void;
  readonly onBack: () => void;
  readonly onClose: () => void;
}

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "loaded"; readonly result: ListModelsResult }
  | { readonly kind: "error"; readonly message: string };

type PickerStep = "model" | "effort" | "tier";

function formatModelLabel(entry: ModelEntry, isSelected: boolean): string {
  const badges: string[] = [];
  if (entry.default === true) { badges.push("default"); }
  if (entry.effortLevels !== undefined && entry.effortLevels.length > 0) { badges.push(`effort:${String(entry.effortLevels.length)}`); }
  if (entry.serviceTiers !== undefined && entry.serviceTiers.length > 0) { badges.push(`tiers:${String(entry.serviceTiers.length)}`); }
  if (entry.disabled !== undefined) { badges.push(`disabled: ${entry.disabled.reason}`); }
  const suffix = badges.length > 0 ? ` [${badges.join(", ")}]` : "";
  return `${isSelected ? "▸ " : "  "}${entry.displayName ?? entry.id}${suffix}`;
}

function SimpleOptionList(props: {
  readonly options: readonly string[];
  readonly selectedIndex: number;
  readonly defaultOption: string | undefined;
  readonly onChoose: (value: string) => void;
}): JSX.Element {
  const { palette } = useTheme();
  return (
    <DialogList items={props.options} index={props.selectedIndex}>
      {(opt, isSelected) => (
        <box
          paddingLeft={1}
          paddingRight={1}
          backgroundColor={isSelected() ? palette().selectionBg : palette().surfaceElevated}
          onMouseUp={() => {
            props.onChoose(opt);
          }}
        >
          <text height={1} truncate={true} fg={isSelected() ? palette().selectionFg : palette().fg}>
            {`${isSelected() ? "▸ " : "  "}${opt}${opt === props.defaultOption ? " (default)" : ""}`}
          </text>
        </box>
      )}
    </DialogList>
  );
}

export function ModelDialog(props: ModelDialogProps): JSX.Element {
  const { palette } = useTheme();
  const [loadState, setLoadState] = createSignal<LoadState>({ kind: "loading" });
  const [step, setStep] = createSignal<PickerStep>("model");
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  const [chosenModel, setChosenModel] = createSignal<ModelEntry | null>(null);
  const [chosenEffort, setChosenEffort] = createSignal<string | undefined>();

  const loadModels = async (): Promise<void> => {
    setLoadState({ kind: "loading" });
    try {
      const result = await props.host.listModels(props.runtimeId, props.cwd);
      setLoadState({ kind: "loaded", result });
      if (result.kind === "ok" && props.currentModel !== undefined) {
        const idx = result.models.findIndex((m) => m.id === props.currentModel);
        if (idx !== -1) {
          setSelectedIndex(idx);
        }
      }
    } catch (error) {
      setLoadState({ kind: "error", message: error instanceof Error ? error.message : String(error) });
    }
  };

  onMount(() => {
    void loadModels();
  });

  const models = createMemo<readonly ModelEntry[]>(() => {
    const state = loadState();
    return state.kind === "loaded" && state.result.kind === "ok" ? state.result.models : [];
  });
  const effortOptions = createMemo<readonly string[]>(() => chosenModel()?.effortLevels ?? []);
  const tierOptions = createMemo<readonly string[]>(() => chosenModel()?.serviceTiers ?? []);

  const currentList = (): readonly ModelEntry[] | readonly string[] => {
    if (step() === "model") { return models(); }
    return step() === "effort" ? effortOptions() : tierOptions();
  };

  const finish = (modelId: string, effort?: string, serviceTier?: string): void => {
    props.onClose();
    void props.onApply({
      model: modelId,
      ...(effort === undefined ? {} : { effort }),
      ...(serviceTier === undefined ? {} : { serviceTier }),
    });
  };

  const selectModel = (entry: ModelEntry): void => {
    if (entry.disabled !== undefined) {
      return;
    }
    setChosenModel(entry);
    setChosenEffort(undefined);
    if (entry.effortLevels !== undefined && entry.effortLevels.length > 0) {
      const idx = entry.defaultEffort === undefined ? 0 : Math.max(0, entry.effortLevels.indexOf(entry.defaultEffort));
      setSelectedIndex(idx);
      setStep("effort");
      return;
    }
    if (entry.serviceTiers !== undefined && entry.serviceTiers.length > 0) {
      const idx = entry.defaultServiceTier === undefined ? 0 : Math.max(0, entry.serviceTiers.indexOf(entry.defaultServiceTier));
      setSelectedIndex(idx);
      setStep("tier");
      return;
    }
    finish(entry.id);
  };

  const selectEffort = (effort: string): void => {
    const entry = chosenModel();
    if (entry === null) {
      return;
    }
    setChosenEffort(effort);
    if (entry.serviceTiers !== undefined && entry.serviceTiers.length > 0) {
      const idx = entry.defaultServiceTier === undefined ? 0 : Math.max(0, entry.serviceTiers.indexOf(entry.defaultServiceTier));
      setSelectedIndex(idx);
      setStep("tier");
      return;
    }
    finish(entry.id, effort);
  };

  const selectTier = (tier: string): void => {
    const entry = chosenModel();
    if (entry !== null) {
      finish(entry.id, chosenEffort(), tier);
    }
  };

  const goBack = (): void => {
    const model = chosenModel();
    if (step() === "model" || model === null) {
      props.onBack();
    } else if (step() === "tier" && effortOptions().length > 0) {
      setStep("effort");
      const index = effortOptions().indexOf(chosenEffort() ?? "");
      setSelectedIndex(Math.max(0, index));
    } else {
      setStep("model");
      setSelectedIndex(Math.max(0, models().indexOf(model)));
    }
  };

  const choose = (): void => {
    const idx = selectedIndex();
    const state = loadState();
    if (state.kind === "loaded" && state.result.kind === "unauthenticated") {
      props.onOpenLogin();
    } else if (step() === "model") {
      const entry = models()[idx];
      if (entry !== undefined) { selectModel(entry); }
    } else if (step() === "effort") {
      const effort = effortOptions()[idx];
      if (effort !== undefined) { selectEffort(effort); }
    } else {
      const tier = tierOptions()[idx];
      if (tier !== undefined) { selectTier(tier); }
    }
  };

  useKeyboard((key) => {
    const state = loadState();
    const login = state.kind === "loaded" && state.result.kind === "unauthenticated";
    if (key.name === "backspace" && step() !== "model") {
      key.preventDefault();
      batch(goBack);
      return;
    }
    handleListKey(key, {
      length: login ? 1 : currentList().length,
      index: selectedIndex(),
      move: (index) => { setSelectedIndex(index); },
      choose: () => { batch(choose); },
      back: () => { batch(goBack); },
    });
  });

  const subtitle = (): string => {
    const m = chosenModel();
    const s = step();
    if (s === "model") {
      const total = models().length;
      const position = total === 0 ? "" : `${selectedIndex() + 1}/${total} · `;
      return `${position}Runtime: ${props.runtimeId} · ↑↓/jk move · ←/h back · →/l/Enter choose`;
    }
    if (s === "effort") {
      return `Select reasoning effort · ←/h back · →/l choose · Model: ${m?.displayName ?? m?.id ?? ""}`;
    }
    return `Select service tier · ←/h back · →/l choose · Model: ${m?.displayName ?? m?.id ?? ""}`;
  };

  const renderLoaded = (result: ListModelsResult): JSX.Element => {
    if (result.kind === "unauthenticated") {
      return (
        <box flexDirection="column" gap={1}>
          <text fg={palette().warning}>{result.detail ?? "Authentication required before listing models."}</text>
          <text fg={palette().accent} onMouseUp={() => { props.onOpenLogin(); }}>[Open /login]</text>
        </box>
      );
    }
    if (result.kind === "unsupported") {
      return <text fg={palette().warning}>{result.reason}</text>;
    }
    return (
      <Show
        when={step() === "model"}
        fallback={
          <SimpleOptionList
            options={step() === "effort" ? effortOptions() : tierOptions()}
            selectedIndex={selectedIndex()}
            defaultOption={step() === "effort" ? chosenModel()?.defaultEffort : chosenModel()?.defaultServiceTier}
            onChoose={step() === "effort" ? selectEffort : selectTier}
          />
        }
      >
        <Show
          when={result.models.length > 0}
          fallback={<text fg={palette().muted}>No models reported by this runtime.</text>}
        >
          <DialogList items={result.models} index={selectedIndex()}>
            {(entry, isSelected) => {
              const fgColor = (): string => {
                if (entry.disabled !== undefined) {
                  return palette().muted;
                }
                return isSelected() ? palette().selectionFg : palette().fg;
              };
              return (
                <box
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={isSelected() ? palette().selectionBg : palette().surfaceElevated}
                  onMouseUp={() => { selectModel(entry); }}
                >
                  <text height={1} truncate={true} fg={fgColor()}>{formatModelLabel(entry, isSelected())}</text>
                </box>
              );
            }}
          </DialogList>
        </Show>
      </Show>
    );
  };

  const renderBody = (): JSX.Element => {
    const state = loadState();
    if (state.kind === "loading") {
      return <text fg={palette().muted}>{`Loading models for ${props.runtimeId}...`}</text>;
    }
    if (state.kind === "error") {
      return <text fg={palette().error}>{state.message}</text>;
    }
    return renderLoaded(state.result);
  };

  return (
    <DialogFrame title="Model & Reasoning" subtitle={subtitle()} onClose={props.onClose}>
      {renderBody()}
    </DialogFrame>
  );
}
