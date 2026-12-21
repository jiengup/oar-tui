import type {
  ApprovalDecision,
  UserQuestionAnswer,
  UserQuestionItem,
} from "@botiverse/oar/browser";
import { testRender, useRenderer } from "@opentui/solid";
import { createSignal, onCleanup, type JSX } from "solid-js";
import { expect, test, vi } from "vitest";
import type { TranscriptStore } from "../../src/projection/index.js";
import { ApprovalDock } from "../../src/tui/components/dock/approval-dock.js";
import { QuestionDock } from "../../src/tui/components/dock/question-dock.js";
import { createThemeSyntaxStyle, DARK_THEME, ThemeProvider } from "../../src/tui/theme.js";

type Approval = TranscriptStore["pendingApprovals"][number];
type Question = TranscriptStore["pendingQuestions"][number];

const request = { sessionId: "s", agentPath: ["reviewer"], seq: 1 };
const approval: Approval = {
  ...request,
  requestId: "approval",
  type: "permission",
  prompt: {
    action: { title: "Run command", toolName: "Shell", input: { command: "pwd" } },
    options: [
      { kind: "custom", optionId: "id-1", label: "Run in sandbox" },
      { kind: "acceptForSession", optionId: "id-2" },
    ],
  },
};

const choice: UserQuestionItem = {
  id: "color",
  question: "Choose color",
  multiSelect: false,
  allowOther: false,
  secret: false,
  options: [{ label: "Red" }, { label: "Blue", description: "Cool" }],
};
const secret: UserQuestionItem = {
  id: "code",
  question: "Enter code",
  multiSelect: false,
  allowOther: true,
  secret: true,
};

function questions(...items: UserQuestionItem[]): Question {
  return { ...request, requestId: "q", type: "question", prompt: { questions: items } };
}

async function mount(node: () => JSX.Element) {
  const ui = await testRender(
    () => {
      const style = createThemeSyntaxStyle(DARK_THEME, useRenderer());
      onCleanup(() => {
        style.destroy();
      });
      return (
        <ThemeProvider value={{ palette: () => DARK_THEME, syntaxStyle: () => style }}>
          {node()}
        </ThemeProvider>
      );
    },
    { width: 96, height: 25 },
  );
  await ui.renderOnce();
  const locate = (label: string) => {
    const lines = ui.captureCharFrame().split("\n");
    const y = lines.findIndex((line) => line.includes(label));
    const x = lines[y]?.indexOf(label);
    if (x === undefined || x < 0) {
      throw new Error(`Missing ${label} in frame`);
    }
    return { x, y };
  };
  const click = async (label: string) => {
    const { x, y } = locate(label);
    await ui.mockMouse.pressDown(x, y);
    await ui.mockMouse.release(x, y);
    await ui.renderOnce();
  };
  return { ...ui, locate, click };
}

test.each([
  ["a", "allow_once"],
  ["r", "reject"],
  ["c", "cancel"],
])("approval shortcut %s works without native choices", async (key, kind) => {
  const answer = vi.fn<(id: string, result: ApprovalDecision) => void>();
  const pending = [{ ...approval, prompt: { action: approval.prompt.action, options: [] } }];
  const ui = await mount(() => (
    <ApprovalDock pendingApprovals={pending} focused={true} onAnswer={answer} />
  ));
  try {
    ui.mockInput.pressKey(key);
    expect(answer).toHaveBeenCalledExactlyOnceWith("approval", { kind });
  } finally {
    await ui.dispose();
  }
});

test("approval targets only the focused head, resets the cursor and sends native ids once", async () => {
  const answer = vi.fn<(id: string, result: ApprovalDecision) => void>();
  const next = { ...approval, requestId: "next" };
  const [pending, setPending] = createSignal<readonly Approval[]>([approval, next]);
  const [focused, setFocused] = createSignal(false);
  const ui = await mount(() => (
    <ApprovalDock pendingApprovals={pending()} focused={focused()} onAnswer={answer} />
  ));
  try {
    const frame = ui.captureCharFrame();
    expect(frame).toContain("Approval 1/2 · reviewer · Shell");
    expect(frame).toContain("Run command");
    expect(frame).toContain("pwd");
    expect(frame).toContain("Allow for session");
    ui.mockInput.pressKey("a");
    await ui.click("Reject");
    expect(answer).not.toHaveBeenCalled();
    setFocused(true);
    ui.mockInput.pressArrow("down");
    ui.mockInput.pressEnter();
    ui.mockInput.pressKey("r");
    expect(answer).toHaveBeenCalledExactlyOnceWith("approval", {
      kind: "option",
      optionId: "id-2",
    });
    setPending([next]);
    await ui.renderOnce();
    expect(ui.captureCharFrame()).toContain("› 1. Run in sandbox");
    ui.mockInput.pressKey("1");
    expect(answer).toHaveBeenLastCalledWith("next", { kind: "option", optionId: "id-1" });
    setPending([]);
    await ui.renderOnce();
    expect(ui.captureCharFrame()).not.toContain("Approval");
    ui.mockInput.pressKey("a");
    expect(answer).toHaveBeenCalledTimes(2);
  } finally {
    await ui.dispose();
  }
});

test("a text selection guards approval clicks and failed callbacks can retry", async () => {
  const answer = vi
    .fn<(id: string, decision: ApprovalDecision) => Promise<void>>()
    .mockRejectedValueOnce(new Error("private detail"))
    .mockResolvedValue(undefined);
  const ui = await mount(() => (
    <ApprovalDock pendingApprovals={[approval]} focused={true} onAnswer={answer} />
  ));
  try {
    const { x, y } = ui.locate("Run command");
    await ui.mockMouse.drag(x, y, x + 4, y, 0, { delayMs: 0 });
    await ui.renderOnce();
    expect(ui.renderer.getSelection()?.getSelectedText()).toContain("Run");
    await ui.click("Run in sandbox");
    expect(answer).not.toHaveBeenCalled();
    ui.renderer.clearSelection();
    await ui.click("Run in sandbox");
    expect(answer).toHaveBeenCalledExactlyOnceWith("approval", {
      kind: "option",
      optionId: "id-1",
    });
    expect(ui.captureCharFrame()).toContain("Try again");
    expect(ui.captureCharFrame()).not.toContain("private detail");
    await ui.click("Reject");
    expect(answer).toHaveBeenLastCalledWith("approval", { kind: "reject" });
  } finally {
    await ui.dispose();
  }
});

test("single and multiple choices use labels, other text is keyed by question id", async () => {
  const answer = vi.fn<(id: string, result: UserQuestionAnswer) => void>();
  const pending = [
    questions(choice, {
      ...choice,
      id: "more",
      question: "Choose extras",
      multiSelect: true,
      allowOther: true,
    }),
  ];
  const ui = await mount(() => (
    <QuestionDock pendingQuestions={pending} focused={true} onAnswer={answer} />
  ));
  try {
    expect(ui.captureCharFrame()).toContain("Questions 1/1");
    await ui.click("Red");
    await ui.click("Blue");
    expect(ui.captureCharFrame()).toContain("[ ] Red");
    expect(ui.captureCharFrame()).toContain("[x] Blue · Cool");
    ui.mockInput.pressTab();
    ui.mockInput.pressKey("1");
    ui.mockInput.pressArrow("down");
    ui.mockInput.pressKey(" ");
    await ui.click("Text");
    await ui.mockInput.typeText("green 3");
    await ui.renderOnce();
    expect(ui.captureCharFrame()).toContain("green 3");
    await ui.click("[Ctrl+S] Submit");
    expect(answer).toHaveBeenCalledExactlyOnceWith("q", {
      kind: "answered",
      answers: {
        color: { selected: ["Blue"] },
        more: { selected: ["Red", "Blue"], text: "green 3" },
      },
    });
  } finally {
    await ui.dispose();
  }
});

test("secret typing and paste never echo, submit preserves raw answer", async () => {
  const answer = vi.fn<(id: string, result: UserQuestionAnswer) => void>();
  const [focused, setFocused] = createSignal(false);
  const pending = [questions(secret)];
  const ui = await mount(() => (
    <QuestionDock pendingQuestions={pending} focused={focused()} onAnswer={answer} />
  ));
  try {
    await ui.mockInput.typeText("ignore");
    await ui.mockInput.pasteBracketedText("skip");
    ui.mockInput.pressEnter();
    expect(answer).not.toHaveBeenCalled();
    setFocused(true);
    await ui.mockInput.typeText("s3cr");
    await ui.renderOnce();
    expect(ui.captureCharFrame()).toContain("••••");
    expect(ui.captureCharFrame()).not.toContain("s3cr");
    await ui.mockInput.pasteBracketedText("et!👩‍💻");
    ui.mockInput.pressBackspace();
    await ui.renderOnce();
    expect(ui.captureCharFrame()).toContain("•••••••");
    expect(ui.captureCharFrame()).not.toContain("et!");
    ui.mockInput.pressEnter();
    expect(answer).toHaveBeenCalledExactlyOnceWith("q", {
      kind: "answered",
      answers: { code: { text: "s3cret!" } },
    });
  } finally {
    await ui.dispose();
  }
});

test("a withdrawn question cannot carry sensitive drafts into the next request", async () => {
  const answer = vi.fn<(id: string, result: UserQuestionAnswer) => void>();
  const [pending, setPending] = createSignal<readonly Question[]>([questions(secret)]);
  const ui = await mount(() => (
    <QuestionDock pendingQuestions={pending()} focused={true} onAnswer={answer} />
  ));
  try {
    await ui.mockInput.typeText("sensitive");
    setPending([{ ...questions({ ...secret, secret: false }), requestId: "replacement" }]);
    await ui.renderOnce();
    expect(ui.captureCharFrame()).not.toContain("sensitive");
    ui.mockInput.pressEnter();
    expect(answer).not.toHaveBeenCalled();
    await ui.click("Decline");
    expect(answer).toHaveBeenCalledExactlyOnceWith("replacement", { kind: "declined" });
    setPending([]);
    await ui.renderOnce();
    expect(ui.captureCharFrame()).not.toContain("Questions");
  } finally {
    await ui.dispose();
  }
});

test("keyboard navigation reveals offscreen options and advances to free text", async () => {
  const answer = vi.fn<(id: string, result: UserQuestionAnswer) => void>();
  const options = Array.from({ length: 13 }, (_, i) => ({ label: `Option ${i + 1}` }));
  const pending = [questions({ ...choice, options }, { ...secret, secret: false })];
  const ui = await mount(() => (
    <QuestionDock pendingQuestions={pending} focused={true} onAnswer={answer} />
  ));
  try {
    expect(ui.captureCharFrame()).not.toContain("Option 13");
    ui.mockInput.pressArrow("up");
    await ui.renderOnce();
    expect(ui.captureCharFrame()).toContain("Option 13");
    ui.mockInput.pressEnter();
    await ui.mockInput.typeText("42");
    await ui.renderOnce();
    expect(ui.captureCharFrame()).toContain("42");
    ui.mockInput.pressEnter();
    expect(answer).toHaveBeenCalledExactlyOnceWith("q", {
      kind: "answered",
      answers: { color: { selected: ["Option 13"] }, code: { text: "42" } },
    });
  } finally {
    await ui.dispose();
  }
});
