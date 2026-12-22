import type { UserQuestionAnswer, UserQuestionItem } from "@botiverse/oar/browser";
import type { ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard, usePaste, useTerminalDimensions } from "@opentui/solid";
import { createSignal, For, Show, type JSX } from "solid-js";
import type { TranscriptStore } from "../../../projection/index.js";
import { useTheme } from "../../theme.js";
import { createReply, DockAction } from "./approval-dock.js";

export interface QuestionDockProps {
  readonly pendingQuestions: TranscriptStore["pendingQuestions"];
  readonly focused: boolean;
  readonly onAnswer: (requestId: string, answer: UserQuestionAnswer) => void | Promise<void>;
}

type Pending = QuestionDockProps["pendingQuestions"][number];
type Answer = Extract<UserQuestionAnswer, { kind: "answered" }>["answers"][string];

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function characters(text: string): string[] {
  return Array.from(segmenter.segment(text), (entry) => entry.segment);
}

function field(question: UserQuestionItem): {
  readonly question: UserQuestionItem;
  readonly labels: readonly string[];
  readonly other: boolean;
  readonly selected: () => readonly string[];
  readonly text: () => string;
  readonly edit: (value: string) => void;
  readonly toggle: (label: string) => void;
  readonly answer: () => Answer;
} {
  const labels = (question.options ?? []).map((option) => option.label);
  const other = labels.length === 0 || question.allowOther;
  const [selected, setSelected] = createSignal<readonly string[]>([]);
  const [text, setText] = createSignal("");
  const toggle = (label: string): void => {
    if (!question.multiSelect) {
      setText("");
      setSelected([label]);
    } else if (selected().includes(label)) {
      setSelected(selected().filter((entry) => entry !== label));
    } else {
      setSelected([...selected(), label]);
    }
  };
  const edit = (value: string): void => {
    if (!question.multiSelect && value.length > 0) {
      setSelected([]);
    }
    setText(value);
  };
  const answer = (): Answer => ({
    ...(selected().length === 0 ? {} : { selected: selected() }),
    ...(text().length === 0 ? {} : { text: text() }),
  });
  return { question, labels, other, selected, text, edit, toggle, answer };
}

function Questions(props: {
  readonly dock: QuestionDockProps;
  readonly request: Pending;
}): JSX.Element {
  const { dock, request } = props;
  const { palette } = useTheme();
  const fields = request.prompt.questions.map((question) => field(question));
  const size = useTerminalDimensions();
  const rows = fields.reduce((sum, item) => sum + 1 + item.labels.length + Number(item.other), 0);
  const [active, setActive] = createSignal(0);
  const [cursor, setCursor] = createSignal(0);
  const positions = new Map<number, number>();
  const current = (): ReturnType<typeof field> | undefined => fields[active()];
  let list: ScrollBoxRenderable | null = null;
  const focus = (index: number, choice = positions.get(index) ?? 0): void => {
    positions.set(index, choice);
    setActive(index);
    setCursor(choice);
    list?.scrollChildIntoView(`question-${index}-${choice}`);
  };
  const reply = createReply<UserQuestionAnswer>(
    () => dock.focused,
    async (answer) => {
      await dock.onAnswer(request.requestId, answer);
      for (const item of fields) {
        item.edit("");
      }
    },
  );
  const hasAnswers = (): boolean =>
    fields.some((item) => item.text().length > 0 || item.selected().length > 0);
  const submit = (): void => {
    const answers = Object.fromEntries(
      fields
        .filter((item) => item.text().length > 0 || item.selected().length > 0)
        .map((item) => [item.question.id, item.answer()]),
    );
    if (Object.keys(answers).length > 0) {
      reply.submit({ kind: "answered", answers });
    }
  };
  const decline = (): void => {
    reply.submit({ kind: "declined" });
  };

  // Keep plaintext out of native renderables (including their undo buffers).
  // Bracketed paste is data, never a sequence of keyboard shortcuts.
  usePaste((event) => {
    const item = current();
    if (!dock.focused || event.defaultPrevented || item === undefined) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (reply.enabled() && item.other) {
      focus(active(), item.labels.length);
      item.edit(item.text() + new TextDecoder().decode(event.bytes).replaceAll(/[\r\n]/gu, ""));
    }
  });
  useKeyboard((key) => {
    const item = current();
    if (
      !reply.enabled() ||
      item === undefined ||
      key.defaultPrevented ||
      key.meta ||
      key.super === true
    ) {
      return;
    }
    const { name } = key;
    const label = item.labels[cursor()];
    const count = item.labels.length + Number(item.other);
    if (key.ctrl) {
      if (key.repeated === true) {
        return;
      }
      if (name === "r") {
        decline();
      } else if (name === "s") {
        submit();
      } else if (name === "u" && label === undefined) {
        item.edit("");
      } else {
        return;
      }
    } else if (name === "tab") {
      focus((active() + (key.shift ? -1 : 1) + fields.length) % fields.length);
    } else if (name === "up" || name === "down") {
      focus(active(), (cursor() + (name === "up" ? -1 : 1) + count) % count);
    } else if (name === "return" || name === "kpenter") {
      if (key.repeated === true) {
        return;
      }
      if (
        label !== undefined &&
        (!item.question.multiSelect || (item.selected().length === 0 && item.text().length === 0))
      ) {
        item.toggle(label);
      }
      if (active() + 1 < fields.length) {
        focus(active() + 1);
      } else {
        submit();
      }
    } else if (name === "space" && label !== undefined) {
      item.toggle(label);
    } else if (label !== undefined && /^[1-9]$/u.test(name)) {
      const index = Number(name) - 1;
      const option = item.labels[index];
      if (option !== undefined) {
        focus(active(), index);
        item.toggle(option);
      }
    } else if (label === undefined && name === "backspace") {
      item.edit(characters(item.text()).slice(0, -1).join(""));
    } else if (item.other && key.sequence.length > 0 && !/\p{Cc}/u.test(key.sequence)) {
      if (label !== undefined) {
        focus(active(), item.labels.length);
      }
      item.edit(item.text() + key.sequence);
    } else {
      return;
    }
    key.preventDefault();
    key.stopPropagation();
  });

  return (
    <box
      border={true}
      borderColor={palette().accent}
      backgroundColor={palette().surface}
      paddingX={1}
      flexShrink={0}
    >
      <text fg={palette().accent}>
        {`Questions 1/${dock.pendingQuestions.length} · ${request.agentPath.join(" / ") || "Main"}`}
      </text>
      <scrollbox
        ref={(el) => {
          list = el;
        }}
        height={Math.min(rows, 10, Math.max(2, size().height - 9))}
      >
        <For each={fields}>
          {(item, index) => {
            const { question, labels } = item;
            const masked = question.secret;
            const here = (choice: number): boolean => index() === active() && choice === cursor();
            const color = (choice: number): string =>
              here(choice) ? palette().accent : palette().fg;
            const value = (): string =>
              masked ? "•".repeat(characters(item.text()).length) : item.text();
            return (
              <box>
                <text fg={active() === index() ? palette().accent : palette().muted}>
                  {`${question.header ?? String(index() + 1)} · ${question.question}${question.multiSelect ? " (multiple)" : ""}`}
                </text>
                <For each={question.options}>
                  {(option, choice) => (
                    <box id={`question-${index()}-${choice()}`}>
                      <DockAction
                        enabled={reply.enabled()}
                        label={`${here(choice()) ? "›" : " "} ${choice() + 1}. [${item.selected().includes(option.label) ? "x" : " "}] ${option.label}${option.description === undefined ? "" : ` · ${option.description}`}`}
                        color={color(choice())}
                        run={() => {
                          focus(index(), choice());
                          item.toggle(option.label);
                        }}
                      />
                    </box>
                  )}
                </For>
                <Show when={item.other}>
                  <box
                    id={`question-${index()}-${labels.length}`}
                    backgroundColor={palette().inputBg}
                  >
                    <DockAction
                      enabled={reply.enabled()}
                      color={color(labels.length)}
                      label={`${here(labels.length) ? "›" : " "} ${masked ? "Secret" : "Text"}  ${value()}${here(labels.length) && reply.enabled() ? "▏" : ""}`}
                      run={() => {
                        focus(index(), labels.length);
                      }}
                    />
                  </box>
                </Show>
              </box>
            );
          }}
        </For>
      </scrollbox>
      <text fg={palette().muted}>↑↓ Move · Space Toggle · Tab Question · Enter Next/Submit</text>
      <box flexDirection="row" gap={2} flexWrap="wrap">
        <DockAction
          enabled={reply.enabled() && hasAnswers()}
          color={palette().success}
          label="[Ctrl+S] Submit"
          run={submit}
        />
        <DockAction
          enabled={reply.enabled()}
          color={palette().error}
          label="[Ctrl+R] Decline"
          run={decline}
        />
        <Show when={reply.status()}>
          <text fg={palette().warning}>{reply.status()}</text>
        </Show>
      </box>
    </box>
  );
}

export function QuestionDock(props: QuestionDockProps): JSX.Element {
  return (
    <Show keyed when={props.pendingQuestions[0]}>
      {(request) => <Questions dock={props} request={request} />}
    </Show>
  );
}
