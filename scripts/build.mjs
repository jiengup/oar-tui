import { readFile } from "node:fs/promises";
import path from "node:path";
import * as esbuild from "esbuild";
import { transformOpenTuiTsx } from "./solid-transform.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");

/** @type {import("esbuild").Plugin} */
const solidUniversalPlugin = {
  name: "oar-tui-solid-universal",
  setup(build) {
    build.onResolve({ filter: /^solid-js(?:\/store)?$/ }, (args) => {
      if (args.path === "solid-js") {
        return { path: "solid-js/dist/solid.js", external: true };
      }
      if (args.path === "solid-js/store") {
        return { path: "solid-js/store/dist/store.js", external: true };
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

await esbuild.build({
  entryPoints: [path.join(rootDir, "src/index.ts")],
  outfile: path.join(rootDir, "dist/index.js"),
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node26",
  sourcemap: true,
  packages: "external",
  plugins: [solidUniversalPlugin],
});
