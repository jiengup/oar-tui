import type { ProviderLoginEvent, ProviderLoginPrompt } from "@botiverse/oar";
import { useKeyboard } from "@opentui/solid";
import { createSignal, For, onMount, Show, type JSX } from "solid-js";
import type { HostController, HostSnapshot, LoginFlowState, RuntimeProbeSummary } from "../../../host/index.js";
import { DialogFrame } from "../../primitives/index.js";
import { useTheme } from "../../theme.js";

export interface RuntimeLoginDialogProps {
  readonly host: HostController;
  readonly snapshot: HostSnapshot;
  readonly selectedRuntimeId: string;
  readonly autoStartLogin?: boolean;
  readonly onSelectRuntime: (runtimeId: string) => void;
  readonly onCopyText: (text: string, label: string) => void;
  readonly onClose: () => void;
}

function formatRuntimeLine(rt: RuntimeProbeSummary, isActive: boolean, isSelected: boolean): string {
  const prefix = isSelected ? "▸ " : "  ";
  const activeTag = isActive ? " (active)" : "";
  const install = rt.installation.kind === "available"
    ? ("version" in rt.installation ? (rt.installation.version ?? "installed") : "bundled")
    : rt.installation.kind;
  const auth = rt.authStatus === undefined ? "auth:?" : rt.authStatus.kind;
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
  const [promptInput, setPromptInput] = createSignal("");
  const [selectOptionIdx, setSelectOptionIdx] = createSignal(0);
  const [loginError, setLoginError] = createSignal<string | null>(null);

  const loginState = (): LoginFlowState => props.snapshot.loginFlow;
  const runtimes = (): readonly RuntimeProbeSummary[] => props.snapshot.runtimes;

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

  onMount(() => {
    const idx = runtimes().findIndex((rt) => rt.id === props.selectedRuntimeId);
    if (idx !== -1) {
      setSelectedIndex(idx);
    }
    if (props.autoStartLogin === true && props.selectedRuntimeId.length > 0) {
      void startLoginFor(props.selectedRuntimeId);
    }
  });

  const handleClose = (): void => {
    const status = loginState().status;
    if (status === "running" || status === "awaiting_input") {
      props.host.loginFlow.cancel();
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

  useKeyboard((key) => {
    const prompt = loginState().pendingPrompt;
    if (prompt !== null) {
      if (prompt.kind === "select") {
        const len = prompt.options.length;
        if (key.name === "down" && len > 0) {
          key.preventDefault();
          setSelectOptionIdx((prev) => (prev + 1) % len);
        } else if (key.name === "up" && len > 0) {
          key.preventDefault();
          setSelectOptionIdx((prev) => (prev - 1 + len) % len);
        } else if (key.name === "return" || key.name === "enter") {
          key.preventDefault();
          submitPromptValue(prompt);
        }
        return;
      }
      if (key.name === "return" || key.name === "enter") {
        key.preventDefault();
        submitPromptValue(prompt);
      } else if (key.name === "backspace") {
        key.preventDefault();
        setPromptInput((prev) => prev.slice(0, -1));
      } else if (
        key.sequence.length > 0 &&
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
    if (key.name === "down" && list.length > 0) {
      key.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % list.length);
    } else if (key.name === "up" && list.length > 0) {
      key.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + list.length) % list.length);
    } else if (key.name === "return" || key.name === "enter") {
      key.preventDefault();
      const target = list[selectedIndex()];
      if (target !== undefined) {
        props.onSelectRuntime(target.id);
        props.onClose();
      }
    } else if (key.sequence === "l" && !key.ctrl && !key.meta) {
      key.preventDefault();
      const target = list[selectedIndex()];
      if (target !== undefined) {
        void startLoginFor(target.id);
      }
    }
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
      subtitle="Up/Down + Enter to switch runtime · Press l to login"
      onClose={handleClose}
    >
      <box flexDirection="column">
        <For each={runtimes()}>
          {(rt, idx) => {
            const isSelected = (): boolean => idx() === selectedIndex();
            const isActive = (): boolean => rt.id === props.selectedRuntimeId;
            return (
              <box
                flexDirection="row"
                justifyContent="space-between"
                paddingLeft={1}
                paddingRight={1}
                backgroundColor={isSelected() ? palette().selectionBg : palette().surfaceElevated}
              >
                <text
                  fg={isSelected() ? palette().selectionFg : palette().fg}
                  onMouseUp={() => {
                    props.onSelectRuntime(rt.id);
                    props.onClose();
                  }}
                >
                  {formatRuntimeLine(rt, isActive(), isSelected())}
                </text>
                <text
                  fg={isSelected() ? palette().selectionFg : palette().accent}
                  onMouseUp={() => { void startLoginFor(rt.id); }}
                >
                  [Login]
                </text>
              </box>
            );
          }}
        </For>
      </box>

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
