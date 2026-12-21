import type { Runtime } from "@botiverse/oar/capabilities";
import { antigravityRuntime } from "@botiverse/oar/runtimes/antigravity";
import { codexRuntime } from "@botiverse/oar/runtimes/codex";

export interface RuntimeCatalog {
  readonly list: () => readonly Runtime[];
  readonly ids: () => readonly string[];
  readonly get: (id: string) => Runtime | undefined;
}

export function createRuntimeCatalog(runtimes: readonly Runtime[]): RuntimeCatalog {
  const byId = new Map<string, Runtime>();
  for (const runtime of runtimes) {
    byId.set(runtime.id, runtime);
  }
  const ordered = [...byId.values()];
  const orderedIds = ordered.map((runtime) => runtime.id);
  return {
    list: (): readonly Runtime[] => ordered,
    ids: (): readonly string[] => orderedIds,
    get: (id: string): Runtime | undefined => byId.get(id),
  };
}

export function createDefaultRuntimeCatalog(): RuntimeCatalog {
  return createRuntimeCatalog([codexRuntime, antigravityRuntime]);
}
