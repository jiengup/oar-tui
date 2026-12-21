import { createRenderEffect, createRoot } from "solid-js";
import { createStore } from "solid-js/store";
import { expect, test } from "vitest";

test("solid-js/store tracks reactive leaf updates under Node client runtime", () => {
  let observations = 0;
  let latestText = "";

  const [state, setState] = createStore({ text: "init" });
  const dispose = createRoot((cleanup) => {
    createRenderEffect(() => {
      latestText = state.text;
      observations += 1;
    });
    return cleanup;
  });

  for (let i = 1; i <= 100; i += 1) {
    setState("text", `delta-${String(i)}`);
  }

  dispose();
  expect(observations).toBe(101);
  expect(latestText).toBe("delta-100");
});
