import type { ProviderLoginEvent, ProviderLoginPrompt } from "@botiverse/oar";
import { useKeyboard } from "@opentui/solid";
import { createEffect, createSignal, For, onMount, Show, type JSX } from "solid-js";
import type { HostController, HostSnapshot, LoginFlowState, RuntimeProbeSummary } from "../../../host/index.js";
import { DialogFrame } from "../../primitives/index.js";
import { useTheme } from "../../theme.js";
import { DialogList, handleListKey } from "./navigation.js";

export interface RuntimeLoginDialogProps {
  readonly host: HostController;
  readonly snapshot: HostSnapshot;
  readonly selectedRuntimeId: string;
  readonly autoStartLogin?: boolean;
  readonly onSelectRuntime: (runtimeId: string) => void;
  readonly onCopyText: (text: string, label: string) => void;
  readonly onBack: () => void;
  readonly onClose: () => void;
}

function formatRuntimeLine(rt: RuntimeProbeSummary, isActive: boolean, isSelected: boolean, isLoading: boolean): string {
  const prefix = isSelected ? "▸ " : "  ";
  const activeTag = isActive ? " (active)" : "";
  const install = rt.installation.kind === "available"
    ? ("version" in rt.installation ? (rt.installation.version ?? "installed") : "bundled")
    : rt.installation.kind;
  const auth = rt.authStatus === undefined ? (isLoading ? "auth: checking..." : "auth:?") : rt.authStatus.kind;
  return `${prefix}${rt.name} [${rt.id}]${activeTag} · ${install} · ${auth}`;
}

function formatLoginEvent(event: ProviderLoginEvent): string {
  if (event.kind === "device_code") {
    return `Code: ${event.userCode} · URL: ${event.verificationUri}`;
  }
  if (event.kind === "auth_url") {
    return event.instructions === undefined
      ? `Open URL: ${event.url}`
      : `${event.instructions} — ${event.url}`;
  }
  return event.message;
}

export function RuntimeLoginDialog(props: RuntimeLoginDialogProps): JSX.Element {
  const { palette } = useTheme();
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  const [hasAlignedSelection, setHasAlignedSelection] = createSignal(false);
  const [probing, setProbing] = createSignal(true);
  const [probeError, setProbeError] = createSignal<string | null>(null);
  const [promptInput, setPromptInput] = createSignal("");
  const [selectOptionIdx, setSelectOptionIdx] = createSignal(0);
  const [loginError, setLoginError] = createSignal<string | null>(null);

  const loginState = (): LoginFlowState => props.snapshot.loginFlow;
  const runtimes = (): readonly RuntimeProbeSummary[] => props.snapshot.runtimes;

  createEffect(() => {
    if (hasAlignedSelection()) {
      return;
    }
    const idx = runtimes().findIndex((rt) => rt.id === props.selectedRuntimeId);
    if (idx !== -1) {
      setSelectedIndex(idx);
      setHasAlignedSelection(true);
    }
  });

  const startLoginFor = async (runtimeId: string): Promise<void> => {
    setLoginError(null);
    setPromptInput("");
    setSelectOptionIdx(0);
    try {
      await props.host.startLogin(runtimeId);
    } catch (error: unknown) {
      setLoginError(error instanceof Error ? error.message : String(error));
    }
  };

  const loadRuntimes = async (): Promise<void> => {
    setProbing(true);
    setProbeError(null);
    try {
      await props.host.probeRuntimes();
    } catch (error: unknown) {
      setProbeError(error instanceof Error ? error.message : String(error));
    } finally {
      setProbing(false);
    }
  };

  onMount(() => {
    void loadRuntimes();
    if (props.autoStartLogin === true && props.selectedRuntimeId.length > 0) {
      void startLoginFor(props.selectedRuntimeId);
    }
  });

  const handleClose = (): void => {
    const status = loginState().status;
    if (status === "running" || status === "awaiting_input") {
      props.host.loginFlow.reset();
    }
    props.onClose();
  };

  const submitPromptValue = (prompt: ProviderLoginPrompt): void => {
    if (prompt.kind === "select") {
      const opt = prompt.options[selectOptionIdx()];
      if (opt !== undefined) {
        props.host.loginFlow.submitPrompt(opt.id);
        setSelectOptionIdx(0);
      }
      return;
    }
    const value = promptInput().trim();
    if (value.length > 0) {
      props.host.loginFlow.submitPrompt(value);
      setPromptInput("");
    }
  };

  const back = (): void => {
    if (loginState().status !== "idle") {
      props.host.loginFlow.reset();
      setSelectOptionIdx(0);
      setPromptInput("");
    } else {
      props.onBack();
    }
  };

  useKeyboard((key) => {
    const prompt = loginState().pendingPrompt;
    if (prompt !== null) {
      if (prompt.kind === "select") {
        handleListKey(key, {
          length: prompt.options.length,
          index: selectOptionIdx(),
          move: (index) => { setSelectOptionIdx(index); },
          choose: () => { submitPromptValue(prompt); },
          back,
        });
        return;
      }
      if (key.name === "left") {
        key.preventDefault();
        back();
        return;
      }
      if (key.name === "return" || key.name === "enter") {
        key.preventDefault();
        submitPromptValue(prompt);
      } else if (key.name === "backspace") {
        key.preventDefault();
        setPromptInput((prev) => prev.slice(0, -1));
      } else if (
        key.sequence.length > 0 && !key.sequence.startsWith("\u001B") &&
        !key.ctrl &&
        !key.meta &&
        key.super !== true &&
        key.name !== "escape" &&
        key.name !== "tab"
      ) {
        key.preventDefault();
        setPromptInput((prev) => prev + key.sequence);
      }
      return;
    }

    const list = runtimes();
    const target = list[selectedIndex()];
    handleListKey(key, {
      length: list.length,
      index: selectedIndex(),
      move: (index) => { setSelectedIndex(index); },
      back,
      choose: () => {
        if (target !== undefined) {
          props.onSelectRuntime(target.id);
          props.onClose();
        }
      },
      forward: () => {
        if (target !== undefined) { void startLoginFor(target.id); }
      },
    });
  });

  const renderPrompt = (prompt: ProviderLoginPrompt): JSX.Element => {
    if (prompt.kind === "select") {
      return (
        <box flexDirection="column" border={true} borderColor={palette().accent} padding={1}>
          <text fg={palette().accent}>{prompt.message}</text>
          <For each={prompt.options}>
            {(opt, idx) => {
              const isSelected = (): boolean => idx() === selectOptionIdx();
              return (
                <box
                  paddingLeft={1}
                  backgroundColor={isSelected() ? palette().selectionBg : palette().surfaceElevated}
                  onMouseUp={() => { props.host.loginFlow.submitPrompt(opt.id); }}
                >
                  <text fg={isSelected() ? palette().selectionFg : palette().fg}>
                    {`${isSelected() ? "▸ " : "  "}${opt.label}${opt.description === undefined ? "" : ` — ${opt.description}`}`}
                  </text>
                </box>
              );
            }}
          </For>
        </box>
      );
    }

    const maskedDisplay = (): string => {
      const value = promptInput();
      if (value.length === 0) {
        return prompt.placeholder ?? "Type or paste value and press Enter...";
      }
      return prompt.kind === "secret" ? "•".repeat(value.length) : value;
    };

    return (
      <box flexDirection="column" flexShrink={0} border={true} borderColor={palette().accent} paddingLeft={1} paddingRight={1}>
        <text fg={palette().accent}>{prompt.message}</text>
        <text fg={promptInput().length === 0 ? palette().muted : palette().fg}>{`> ${maskedDisplay()}`}</text>
      </box>
    );
  };

  return (
    <DialogFrame
      title="Runtimes & Login"
      subtitle={loginState().pendingPrompt === null
        ? "↑↓/jk move · ←/h back · →/l login · Enter switch"
        : (loginState().pendingPrompt?.kind === "select"
          ? "↑↓/jk move · ←/h back · →/l/Enter choose"
          : "Type a value · Enter submit · ← back")}
      onClose={handleClose}
    >
      <Show when={probing()}><text fg={palette().accent}>Loading runtime details...</text></Show>
      <Show when={probeError() !== null}><text fg={palette().error}>{probeError() ?? ""}</text></Show>
      <Show
        when={runtimes().length > 0}
        fallback={<Show when={!probing()}><text fg={palette().muted}>No runtimes available.</text></Show>}
      >
        <DialogList items={runtimes()} index={selectedIndex()}>
          {(rt, isSelected) => {
            const isActive = (): boolean => rt.id === props.selectedRuntimeId;
            return (
              <box flexDirection="row" justifyContent="space-between" paddingLeft={1} paddingRight={1} backgroundColor={isSelected() ? palette().selectionBg : palette().surfaceElevated}>
                <text height={1} truncate={true} fg={isSelected() ? palette().selectionFg : palette().fg} onMouseUp={() => { props.onSelectRuntime(rt.id); props.onClose(); }}>
                  {formatRuntimeLine(rt, isActive(), isSelected(), probing())}
                </text>
                <text height={1} truncate={true} fg={isSelected() ? palette().selectionFg : palette().accent} onMouseUp={() => { void startLoginFor(rt.id); }}>[Login]</text>
              </box>
            );
          }}
        </DialogList>
      </Show>

      <Show when={loginError() !== null}>
        <text fg={palette().error}>{loginError() ?? ""}</text>
      </Show>

      <Show when={loginState().status !== "idle"}>
        <box flexDirection="column" flexShrink={0} border={true} borderColor={palette().border} backgroundColor={palette().surface} paddingLeft={1} paddingRight={1}>
          <text fg={palette().accent}>{`Login (${loginState().runtimeId ?? ""}): ${loginState().status}`}</text>
          <For each={loginState().events}>
            {(event) => (
              <box flexDirection="row" justifyContent="space-between" gap={1}>
                <text fg={palette().fg}>{formatLoginEvent(event)}</text>
                <Show when={event.kind === "auth_url" || event.kind === "device_code"}>
                  <text
                    fg={palette().accent}
                    onMouseUp={() => {
                      if (event.kind === "auth_url") {
                        props.onCopyText(event.url, "login URL");
                      } else if (event.kind === "device_code") {
                        props.onCopyText(event.userCode, "device code");
                      }
                    }}
                  >
                    [Copy]
                  </text>
                </Show>
              </box>
            )}
          </For>
          <Show when={loginState().pendingPrompt}>{(prompt) => renderPrompt(prompt())}</Show>
          <Show when={loginState().result !== null}>
            <text fg={loginState().result?.kind === "logged_in" ? palette().success : palette().warning}>
              {`Result: ${loginState().result?.kind ?? ""}`}
            </text>
          </Show>
        </box>
      </Show>
    </DialogFrame>
  );
}
