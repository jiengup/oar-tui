import { batch } from "solid-js";
import { createStore, reconcile, unwrap, type SetStoreFunction, type StoreReturn } from "solid-js/store";
import {
  emptyProjectedTranscript,
  type ProjectedTranscript,
  type TranscriptItem,
} from "./transcript-rows.js";

export type TranscriptStore = {
  -readonly [K in keyof ProjectedTranscript]: K extends "itemsByKey"
    ? Record<string, TranscriptItem>
    : ProjectedTranscript[K];
};

export function createTranscriptStore(): StoreReturn<TranscriptStore> {
  return createStore<TranscriptStore>(emptyProjectedTranscript());
}

// OAR preserves unchanged input, reasoning and tool references across folds.
// Keep the immutable baseline outside Solid, which adopts and mutates inserted
// objects. Each store retains only its latest snapshot.
const snapshots = new WeakMap<TranscriptStore, ProjectedTranscript>();

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null;
}

function unchanged(before: unknown, after: unknown): boolean {
  if (before === after) {
    return true;
  }
  if (!isRecord(before) || !isRecord(after) || Array.isArray(before) !== Array.isArray(after)) {
    return false;
  }
  const keys = Object.keys(after);
  return (
    keys.length === Object.keys(before).length &&
    keys.every((key) => Object.hasOwn(before, key) && unchanged(before[key], after[key]))
  );
}

/**
 * Snapshot comparison visits row keys (a named delta or late result can change
 * any row). Only changed items reach Solid. One delta produces O(1) leaf writes
 * and never sets rows. Keep UI-only state such as expansion outside this store.
 */
export function reconcileTranscriptStore(
  store: TranscriptStore,
  setStore: SetStoreFunction<TranscriptStore>,
  projected: ProjectedTranscript,
): void {
  const previous = snapshots.get(store) ?? unwrap(store);
  const { rows, itemsByKey } = projected;
  const structural =
    previous.rows.length !== rows.length ||
    rows.some((row, index) => row.key !== previous.rows[index]?.key);

  batch(() => {
    if (structural) {
      setStore("rows", reconcile(structuredClone(rows), { key: "key" }));
      setStore("itemsByKey", reconcile(structuredClone(itemsByKey), { merge: true }));
    } else {
      for (const { key } of rows) {
        const item = itemsByKey[key];
        if (item !== undefined && !unchanged(previous.itemsByKey[key], item)) {
          setStore("itemsByKey", key, reconcile(structuredClone(item), { merge: true }));
        }
      }
    }
    if (!unchanged(previous.status, projected.status)) {
      setStore("status", reconcile(structuredClone(projected.status)));
    }
    if (!unchanged(previous.pendingApprovals, projected.pendingApprovals)) {
      setStore(
        "pendingApprovals",
        reconcile(structuredClone(projected.pendingApprovals), { key: "requestId" }),
      );
    }
    if (!unchanged(previous.pendingQuestions, projected.pendingQuestions)) {
      setStore(
        "pendingQuestions",
        reconcile(structuredClone(projected.pendingQuestions), { key: "requestId" }),
      );
    }
    if (!unchanged(previous.pendingInputs, projected.pendingInputs)) {
      setStore("pendingInputs", reconcile(structuredClone(projected.pendingInputs)));
    }
    if (!unchanged(previous.tasks, projected.tasks)) {
      setStore("tasks", reconcile(structuredClone(projected.tasks), { key: "taskId" }));
    }
    if (!unchanged(previous.notices, projected.notices)) {
      setStore("notices", reconcile(structuredClone(projected.notices), { merge: true }));
    }
    snapshots.set(store, projected);
  });
}
