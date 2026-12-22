import { spawnSync } from "node:child_process";
import path from "node:path";
import { runBuild } from "./build.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const binPath = path.join(rootDir, "bin/oar-tui.mjs");

await runBuild();

const result = spawnSync(process.execPath, [binPath, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: process.env,
});

if (result.error) {
  throw result.error;
}
process.exit(result.status ?? 1);
