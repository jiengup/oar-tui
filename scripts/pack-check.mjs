import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const rootDir = path.resolve(import.meta.dirname, "..");
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
const tempDir = mkdtempSync(path.join(tmpdir(), "oar-tui-pack-check-"));

function runChecked(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    ...options,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `Command failed (${String(result.status)}): ${command} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`,
    );
  }
  return result.stdout;
}

try {
  const packOut = runChecked(npmCmd, ["pack", "--pack-destination", tempDir, "--json"], {
    cwd: rootDir,
  });
  const [packInfo] = JSON.parse(packOut);
  if (!packInfo || typeof packInfo.filename !== "string") {
    throw new Error(`Unexpected npm pack output: ${packOut}`);
  }

  const filePaths = new Set((packInfo.files ?? []).map((entry) => entry.path));
  for (const required of ["bin/oar-tui.mjs", "dist/index.js", "package.json", "README.md"]) {
    if (!filePaths.has(required)) {
      throw new Error(`Packed tarball is missing required file: ${required}`);
    }
  }
  for (const packedPath of filePaths) {
    if (packedPath.startsWith("src/") || packedPath.startsWith("tests/")) {
      throw new Error(`Packed tarball should not include development file: ${packedPath}`);
    }
  }

  const tarballPath = path.join(tempDir, packInfo.filename);
  const installDir = path.join(tempDir, "install");
  runChecked(
    npmCmd,
    ["install", "--prefer-offline", "--no-audit", "--no-fund", "--prefix", installDir, tarballPath],
    { cwd: tempDir },
  );

  const installedBin = path.join(installDir, "node_modules/.bin/oar-tui");
  const versionOut = runChecked(installedBin, ["--version"], { cwd: tempDir }).trim();
  if (!versionOut.startsWith("oar-tui ")) {
    throw new Error(`Unexpected --version output: ${versionOut}`);
  }

  const helpOut = runChecked(installedBin, ["--help"], { cwd: tempDir });
  if (!helpOut.includes("Usage: oar-tui [options]")) {
    throw new Error(`Unexpected --help output: ${helpOut}`);
  }

  process.stdout.write(
    `pack:check passed (${packInfo.filename}, ${String(filePaths.size)} files, ${versionOut})\n`,
  );
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
