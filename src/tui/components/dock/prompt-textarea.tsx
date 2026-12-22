import type { KeyEvent, PasteEvent, TextareaOptions, TextareaRenderable } from "@opentui/core";
import { createSignal, Show, type JSX } from "solid-js";
import { useTheme } from "../../theme.js";

const PROMPT_KEY_BINDINGS: NonNullable<TextareaOptions["keyBindings"]> = [
  { name: "return", action: "submit" },
  { name: "kpenter", action: "submit" },
  { name: "return", shift: true, action: "newline" },
  { name: "kpenter", shift: true, action: "newline" },
  { name: "linefeed", action: "newline" },
  { name: "j", ctrl: true, action: "newline" },
];

const LARGE_PASTE_LINES = 5;
const LARGE_PASTE_CHARS = 400;

export interface PromptComposerHandle {
  readonly focus: () => void;
  readonly blur: () => void;
  readonly setDraft: (text: string) => void;
  readonly getDraft: () => string;
  readonly clear: () => void;
}

export interface PromptTextareaProps {
  readonly placeholder: string;
  readonly focused?: boolean;
  readonly disabled?: boolean;
  readonly statusHint?: string;
  readonly onSubmit: (text: string) => void | Promise<void>;
  readonly handleRef?: (handle: PromptComposerHandle) => void;
}

export function PromptTextarea(props: PromptTextareaProps): JSX.Element {
  const { palette } = useTheme();
  const [pasteNotice, setPasteNotice] = createSignal<string | null>(null);
  const [history, setHistory] = createSignal<readonly string[]>([]);
  let historyIndex = -1;
  let savedDraft = "";
  let editor: TextareaRenderable | null = null;

  const setEditorText = (text: string): void => {
    if (editor === null) {
      return;
    }
    editor.setText(text);
    editor.gotoBufferEnd();
  };

  const handle: PromptComposerHandle = {
    focus: () => {
      editor?.focus();
    },
    blur: () => {
      editor?.blur();
    },
    setDraft: (text: string) => {
      historyIndex = -1;
      savedDraft = text;
      setEditorText(text);
    },
    getDraft: () => editor?.plainText ?? "",
    clear: () => {
      historyIndex = -1;
      savedDraft = "";
      setPasteNotice(null);
      editor?.clear();
    },
  };

  const handleKeyDown = (event: KeyEvent): void => {
    if (editor === null) {
      return;
    }
    const items = history();
    if (items.length === 0) {
      return;
    }

    if (event.name === "up" && !event.shift && !event.ctrl && !event.meta) {
      if (editor.logicalCursor.row === 0) {
        event.preventDefault();
        if (historyIndex === -1) {
          savedDraft = editor.plainText;
          historyIndex = items.length - 1;
        } else if (historyIndex > 0) {
          historyIndex -= 1;
        }
        const entry = items[historyIndex];
        if (entry !== undefined) {
          setEditorText(entry);
        }
      }
      return;
    }

    if (
      event.name === "down" &&
      !event.shift &&
      !event.ctrl &&
      !event.meta &&
      historyIndex !== -1 &&
      editor.logicalCursor.row >= Math.max(0, editor.lineCount - 1)
    ) {
      event.preventDefault();
      if (historyIndex < items.length - 1) {
        historyIndex += 1;
        const entry = items[historyIndex];
        if (entry !== undefined) {
          setEditorText(entry);
        }
      } else {
        historyIndex = -1;
        setEditorText(savedDraft);
      }
    }
  };

  const handlePaste = (event: PasteEvent): void => {
    const pasted = new TextDecoder().decode(event.bytes);
    const lines = pasted.split(/\r?\n/u).length;
    if (lines >= LARGE_PASTE_LINES || pasted.length >= LARGE_PASTE_CHARS) {
      setPasteNotice(`Pasted ${String(lines)} lines (${String(pasted.length)} chars)`);
    }
  };

  const handleSubmit = (): void => {
    if (props.disabled === true || editor === null) {
      return;
    }
    const raw = editor.plainText.trim();
    if (raw.length === 0) {
      return;
    }
    editor.clear();
    historyIndex = -1;
    savedDraft = "";
    setPasteNotice(null);
    setHistory((prev) => (prev.at(-1) === raw ? prev : [...prev.slice(-49), raw]));
    void props.onSubmit(raw);
  };

  return (
    <box
      flexDirection="column"
      flexShrink={0}
      border={true}
      borderColor={props.focused === false ? palette().border : palette().accent}
      backgroundColor={props.focused === false ? palette().inputBg : palette().inputFocusBg}
      paddingLeft={1}
      paddingRight={1}
    >
      <Show when={pasteNotice() !== null}>
        <text fg={palette().warning}>{pasteNotice() ?? ""}</text>
      </Show>
      <textarea
        ref={(el) => {
          editor = el;
          props.handleRef?.(handle);
        }}
        focused={props.focused ?? true}
        height={3}
        maxHeight={8}
        placeholder={props.placeholder}
        placeholderColor={palette().muted}
        textColor={palette().fg}
        focusedTextColor={palette().fg}
        backgroundColor={palette().inputBg}
        focusedBackgroundColor={palette().inputFocusBg}
        keyBindings={PROMPT_KEY_BINDINGS}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onSubmit={handleSubmit}
      />
      <box flexDirection="row" justifyContent="space-between" flexShrink={0}>
        <text fg={palette().muted}>
          {props.statusHint ?? "Enter: send · Shift+Enter / Ctrl+J: newline · /help"}
        </text>
        <text fg={palette().muted}>Ctrl+P: commands · Ctrl+C: clear · Ctrl+D: exit</text>
      </box>
    </box>
  );
}
