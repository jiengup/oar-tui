import type { KeyEvent, PasteEvent, TextareaOptions, TextareaRenderable } from "@opentui/core";
import { createMemo, createRenderEffect, createSignal, Show, type JSX } from "solid-js";
import type { SlashSuggestion } from "../../slash-commands.js";
import { useTheme } from "../../theme.js";
import { SlashSuggestions } from "./slash-suggestions.js";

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
  readonly suggestions: readonly SlashSuggestion[];
  readonly placeholder: string;
  readonly focused?: boolean;
  readonly disabled?: boolean;
  readonly statusHint?: string;
  readonly onTab?: () => void;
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

  const maxCommandLength = createMemo(() => Math.max(0, ...props.suggestions.map((item) => item.label.length)));
  const [prefix, setPrefix] = createSignal("");
  const [selected, setSelected] = createSignal(0);
  const matches = createMemo(() => {
    const query = prefix();
    if (props.focused === false || props.disabled === true || query.length === 0) {
      return [];
    }
    return props.suggestions.filter((item) => item.label.startsWith(query));
  });

  // Native edits can be reported after the next key, including after a Tab
  // completion or history recall. Only a new edit should reopen the menu.
  let lastPrefix = "";
  const syncPrefix = (): void => {
    const text = editor?.lineCount === 1 && editor.editBuffer.getEOL().col <= maxCommandLength()
      ? editor.plainText
      : "";
    const next = text.startsWith("/") ? text.toLowerCase() : "";
    if (next !== lastPrefix) {
      lastPrefix = next;
      setSelected(0);
      setPrefix(next);
    }
  };

  const setEditorText = (text: string): void => {
    if (editor === null) {
      return;
    }
    editor.setText(text);
    editor.gotoBufferEnd();
    lastPrefix = text.startsWith("/") && text.length <= maxCommandLength() ? text.toLowerCase() : "";
    setPrefix("");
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
      if (props.disabled === true) { return; }
      historyIndex = -1;
      savedDraft = "";
      setPasteNotice(null);
      editor?.clear();
      lastPrefix = "";
      setPrefix("");
    },
  };

  const handleKeyDown = (event: KeyEvent): void => {
    if (editor === null) {
      return;
    }
    if (event.name === "up" || event.name === "down" || event.name === "tab") { syncPrefix(); }
    const options = matches();
    if (!event.shift && !event.ctrl && !event.meta && event.super !== true) {
      if (options.length > 0 && (event.name === "up" || event.name === "down")) {
        event.preventDefault();
        const step = event.name === "up" ? -1 : 1;
        setSelected((index) => (index + step + options.length) % options.length);
        return;
      }
      if (event.name === "tab") {
        const option = options[selected()];
        if (option !== undefined) {
          event.preventDefault();
          handle.setDraft(option.label);
        } else if (props.onTab !== undefined && props.focused !== false && props.disabled !== true) {
          event.preventDefault();
          props.onTab();
        }
        return;
      }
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
    syncPrefix();
    const raw = matches()[selected()]?.label ?? editor.plainText.trim();
    if (raw.length === 0) {
      return;
    }
    handle.clear();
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
      <Show when={matches().length > 0}>
        <SlashSuggestions
          items={matches()}
          index={selected()}
          onComplete={handle.setDraft}
          onDismiss={() => { setPrefix(""); }}
        />
      </Show>
      <textarea
        ref={(el) => {
          editor = el;
          // Blurring alone still lets a mouse click focus the native editor.
          createRenderEffect(() => {
            el.focusable = props.disabled !== true;
            if (el.focusable && props.focused !== false) { el.focus(); }
            else { el.blur(); }
          });
          props.handleRef?.(handle);
        }}
        height={3}
        maxHeight={8}
        placeholder={props.placeholder}
        placeholderColor={palette().muted}
        textColor={palette().fg}
        focusedTextColor={palette().fg}
        backgroundColor={palette().inputBg}
        focusedBackgroundColor={palette().inputFocusBg}
        keyBindings={PROMPT_KEY_BINDINGS}
        onContentChange={syncPrefix}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onSubmit={handleSubmit}
      />
      <Show
        when={matches().length > 0}
        fallback={
          <Show when={props.statusHint !== undefined}>
            <text fg={palette().muted}>{props.statusHint ?? ""}</text>
          </Show>
        }
      >
        <text height={1} truncate={true} fg={palette().muted}>↑↓ move · Tab complete · Enter run · Esc close</text>
      </Show>
    </box>
  );
}
