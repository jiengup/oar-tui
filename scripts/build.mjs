import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import * as esbuild from "esbuild";
import { transformOpenTuiTsx } from "./solid-transform.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const solidStoreClientPath = require.resolve("solid-js/store/dist/store.js");

/** @type {import("esbuild").Plugin} */
const solidUniversalPlugin = {
  name: "oar-tui-solid-universal",
  setup(build) {
    build.onResolve({ filter: /^solid-js(?:\/store)?$/ }, (args) => {
      if (args.path === "solid-js") {
        return { path: "solid-js/dist/solid.js", external: true };
      }
      if (args.path === "solid-js/store") {
        // Bundle solid-js/store so its internal `solid-js` import is rewritten
        // to `solid-js/dist/solid.js` instead of Node's SSR `server.js`.
        return { path: solidStoreClientPath };
      }
      return undefined;
    });

    build.onLoad({ filter: /\.tsx$/ }, async (args) => {
      const source = await readFile(args.path, "utf8");
      const transformed = await transformOpenTuiTsx(source, args.path);
      return {
        contents: transformed?.code ?? source,
        loader: "js",
      };
    });
  },
};

/** @type {import("esbuild").BuildOptions} */
export const buildOptions = {
  entryPoints: [path.join(rootDir, "src/index.ts")],
  outfile: path.join(rootDir, "dist/index.js"),
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node26",
  sourcemap: true,
  packages: "external",
  plugins: [solidUniversalPlugin],
};

export async function runBuild({ watch = false } = {}) {
  if (watch) {
    const ctx = await esbuild.context(buildOptions);
    await ctx.watch();
    process.stdout.write("Watching oar-tui sources for changes...\n");
    return ctx;
  }
  await esbuild.build(buildOptions);
  return null;
}

if (import.meta.main) {
  const watch = process.argv.includes("--watch");
  await runBuild({ watch });
}
