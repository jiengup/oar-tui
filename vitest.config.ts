import { createRequire } from "node:module";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { transformOpenTuiTsx } from "./scripts/solid-transform.mjs";

const require = createRequire(import.meta.url);
const solidClientEntry = require.resolve("solid-js/dist/solid.js");
const solidStoreClientEntry = require.resolve("solid-js/store/dist/store.js");

function opentuiSolidPlugin(): Plugin {
  return {
    name: "oar-tui-opentui-solid",
    enforce: "pre",
    async transform(code, id): Promise<{ readonly code: string; readonly map: null } | null> {
      const cleanId = id.split("?", 1)[0] ?? id;
      if (!cleanId.endsWith(".tsx")) {
        return null;
      }
      const transformed = await transformOpenTuiTsx(code, cleanId);
      return transformed;
    },
  };
}

export default defineConfig({
  plugins: [opentuiSolidPlugin()],
  resolve: {
    alias: [
      { find: /^solid-js$/u, replacement: solidClientEntry },
      { find: /^solid-js\/store$/u, replacement: solidStoreClientEntry },
    ],
  },
  test: {
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    pool: "forks",
    execArgv: ["--experimental-ffi", "--disable-warning=ExperimentalWarning"],
    server: {
      deps: {
        inline: [/solid-js/u, /@opentui\/solid/u, /@opentui\/keymap/u],
      },
    },
    testTimeout: 30_000,
    update: process.env.CI === undefined ? "all" : "none",
  },
});
