import type { ListModelsResult, ModelEntry } from "@botiverse/oar";
import { useKeyboard } from "@opentui/solid";
import { createMemo, createSignal, For, onMount, Show, type JSX } from "solid-js";
import type { HostController } from "../../../host/index.js";
import { DialogFrame } from "../../primitives/index.js";
import { useTheme } from "../../theme.js";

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
    <box flexDirection="column">
      <For each={props.options}>
        {(opt, idx) => {
          const isSelected = (): boolean => idx() === props.selectedIndex;
          return (
            <box
              paddingLeft={1}
              paddingRight={1}
              backgroundColor={isSelected() ? palette().selectionBg : palette().surfaceElevated}
              onMouseUp={() => {
                props.onChoose(opt);
              }}
            >
              <text fg={isSelected() ? palette().selectionFg : palette().fg}>
                {`${isSelected() ? "▸ " : "  "}${opt}${opt === props.defaultOption ? " (default)" : ""}`}
              </text>
            </box>
          );
        }}
      </For>
    </box>
  );
}

export function ModelDialog(props: ModelDialogProps): JSX.Element {
  const { palette } = useTheme();
  const [loadState, setLoadState] = createSignal<LoadState>({ kind: "loading" });
  const [step, setStep] = createSignal<PickerStep>("model");
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  const [chosenModel, setChosenModel] = createSignal<ModelEntry | null>(null);
  const [chosenEffort, setChosenEffort] = createSignal<string | undefined>(props.currentEffort);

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

  const currentListLength = (): number => {
    const s = step();
    if (s === "model") {
      return models().length;
    }
    return s === "effort" ? effortOptions().length : tierOptions().length;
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

  useKeyboard((key) => {
    const len = currentListLength();
    if (key.name === "down" && len > 0) {
      key.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % len);
    } else if (key.name === "up" && len > 0) {
      key.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + len) % len);
    } else if (key.name === "backspace" && step() !== "model") {
      key.preventDefault();
      setStep("model");
      setSelectedIndex(0);
    } else if ((key.name === "return" || key.name === "enter") && len > 0) {
      key.preventDefault();
      const idx = Math.min(selectedIndex(), len - 1);
      const s = step();
      if (s === "model") {
        const entry = models()[idx];
        if (entry !== undefined) { selectModel(entry); }
      } else if (s === "effort") {
        const effort = effortOptions()[idx];
        if (effort !== undefined) { selectEffort(effort); }
      } else {
        const tier = tierOptions()[idx];
        if (tier !== undefined) { selectTier(tier); }
      }
    }
  });

  const subtitle = (): string => {
    const m = chosenModel();
    const s = step();
    if (s === "model") {
      return `Runtime: ${props.runtimeId} · Up/Down + Enter to choose`;
    }
    if (s === "effort") {
      return `Model: ${m?.displayName ?? m?.id ?? ""} · Select reasoning effort (Backspace to go back)`;
    }
    return `Model: ${m?.displayName ?? m?.id ?? ""} · Select service tier (Backspace to go back)`;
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
          <Show
            when={step() === "effort"}
            fallback={
              <SimpleOptionList
                options={tierOptions()}
                selectedIndex={selectedIndex()}
                defaultOption={chosenModel()?.defaultServiceTier}
                onChoose={selectTier}
              />
            }
          >
            <SimpleOptionList
              options={effortOptions()}
              selectedIndex={selectedIndex()}
              defaultOption={chosenModel()?.defaultEffort}
              onChoose={selectEffort}
            />
          </Show>
        }
      >
        <Show
          when={result.models.length > 0}
          fallback={<text fg={palette().muted}>No models reported by this runtime.</text>}
        >
          <box flexDirection="column">
            <For each={result.models}>
              {(entry, idx) => {
                const isSelected = (): boolean => idx() === selectedIndex();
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
                    <text fg={fgColor()}>{formatModelLabel(entry, isSelected())}</text>
                  </box>
                );
              }}
            </For>
          </box>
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
