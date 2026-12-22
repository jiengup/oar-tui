import type { InstallationSnapshot } from "@botiverse/oar";
import type { AvailableInstallation, Runtime } from "@botiverse/oar/capabilities";
import {
  installationUnavailableReason,
  probeInstallation,
  type HostError,
} from "./types.js";

export interface InstallationCache {
  readonly available: Map<string, AvailableInstallation>;
  readonly probeCoalesced: (runtime: Runtime) => Promise<InstallationSnapshot>;
  readonly resolveAvailable: (
    runtime: Runtime,
    onUnavailable: (error: HostError) => void,
  ) => Promise<AvailableInstallation>;
}

export function createInstallationCache(): InstallationCache {
  const available = new Map<string, AvailableInstallation>();
  const inFlight = new Map<string, Promise<InstallationSnapshot>>();

  const probeCoalesced = async (runtime: Runtime): Promise<InstallationSnapshot> => {
    const cached = available.get(runtime.id);
    if (cached !== undefined) {
      return cached;
    }
    const existing = inFlight.get(runtime.id);
    if (existing !== undefined) {
      return existing;
    }
    const promise = probeInstallation(runtime);
    inFlight.set(runtime.id, promise);
    try {
      const result = await promise;
      return result;
    } finally {
      inFlight.delete(runtime.id);
    }
  };

  return {
    available,
    probeCoalesced,
    resolveAvailable: async (
      runtime: Runtime,
      onUnavailable: (error: HostError) => void,
    ): Promise<AvailableInstallation> => {
      const cached = available.get(runtime.id);
      if (cached !== undefined) {
        return cached;
      }
      const installation = await probeCoalesced(runtime);
      if (installation.kind !== "available") {
        const error: HostError = {
          kind: "runtime_unavailable",
          message: `${runtime.brand.name} is not available: ${installationUnavailableReason(installation)}`,
          runtimeId: runtime.id,
        };
        onUnavailable(error);
        throw new Error(error.message);
      }
      available.set(runtime.id, installation);
      return installation;
    },
  };
}
