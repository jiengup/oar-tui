import { createDefaultRuntimeCatalog } from "./host/index.js";
import { mountAppShell } from "./tui/app.js";

export async function runCli(argv: readonly string[]): Promise<void> {
  if (argv.includes("--version") || argv.includes("-v")) {
    process.stdout.write("oar-tui 0.1.0\n");
    return;
  }

  const catalog = createDefaultRuntimeCatalog();
  const runtimeIds = catalog.ids();
  await mountAppShell({ title: "oar-tui", runtimeIds });
}
