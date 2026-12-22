# oar-tui

Engineering-grade OpenTUI terminal interface for `@botiverse/oar` (MVP: Codex & Antigravity).

## Requirements

- **Node.js `>= 26.4.0`** (uses `--experimental-ffi`, automatically re-execed by `bin/oar-tui.mjs`), or **Bun `>= 1.3.14`**.

## Quick Start (Development)

```bash
npm install
npm run dev
```

Pass CLI options after `--`:

```bash
npm run dev -- --runtime codex --cwd /path/to/repo
npm run start -- --resume <sessionId>
```

## Local / Global Installation

Install the `oar-tui` CLI globally from a local checkout:

```bash
# Symlink into global npm bin (best for local development)
npm run install:local

# Or install as a packed global package
npm install -g .
```

Then run from any workspace:

```bash
oar-tui
oar-tui --runtime antigravity --model <id>
oar-tui --resume <sessionId>
```

## Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Build `dist/index.js` and launch `oar-tui` (forwards CLI args) |
| `npm run start` | Build (`prestart`) and launch `bin/oar-tui.mjs` |
| `npm run build` | Bundle `src/index.ts` → `dist/index.js` (+ sourcemap) |
| `npm run build:watch` | Incremental rebuild on source changes |
| `npm run clean` | Remove `dist/` |
| `npm run check` | Run `typecheck`, `lint`, `test`, and `build` |
| `npm run pack:check` | Verify `npm pack` tarball contents and clean install execution |
| `npm run install:local` | Build and `npm link` the `oar-tui` CLI globally |
