#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const isBun = typeof process.versions.bun === "string";

function parseVersion(version) {
  const parts = version.split(".").map((part) => Number.parseInt(part, 10));
  return { major: parts[0] ?? 0, minor: parts[1] ?? 0 };
}

if (!isBun) {
  const { major, minor } = parseVersion(process.versions.node);
  if (major < 26 || (major === 26 && minor < 4)) {
    process.stderr.write(
      `oar-tui requires Node.js >= 26.4.0 (with --experimental-ffi) or Bun >= 1.3.14. Found Node.js ${process.versions.node}.\n`,
    );
    process.exit(1);
  }

  const hasFfiFlag = process.execArgv.includes("--experimental-ffi");
  if (!hasFfiFlag && process.env.OAR_TUI_REEXEC !== "1") {
    const selfPath = fileURLToPath(import.meta.url);
    const result = spawnSync(
      process.execPath,
      [
        "--experimental-ffi",
        "--disable-warning=ExperimentalWarning",
        selfPath,
        ...process.argv.slice(2),
      ],
      {
        stdio: "inherit",
        env: { ...process.env, OAR_TUI_REEXEC: "1" },
      },
    );
    process.exit(result.status ?? 1);
  }

  // Ensure every module (including solid-js/store and @opentui/solid) resolves
  // to SolidJS's client reactive runtime rather than Node's SSR server.js.
  const { createRequire, registerHooks } = await import("node:module");
  const require = createRequire(import.meta.url);
  const solidClientUrl = pathToFileURL(require.resolve("solid-js/dist/solid.js")).href;
  const solidStoreClientUrl = pathToFileURL(
    require.resolve("solid-js/store/dist/store.js"),
  ).href;

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "solid-js") {
        return { shortCircuit: true, url: solidClientUrl };
      }
      if (specifier === "solid-js/store") {
        return { shortCircuit: true, url: solidStoreClientUrl };
      }
      return nextResolve(specifier, context);
    },
  });
}

const { runCli } = await import("../dist/index.js");
await runCli(process.argv.slice(2));
