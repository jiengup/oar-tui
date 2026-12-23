# oar-tui Engineering Guidelines

`oar-tui` is a lean, engineering-grade OpenTUI (`@opentui/solid`) terminal interface for `@botiverse/oar` (MVP: Codex & Antigravity).

## Architecture (Enforced by `tests/architecture-boundaries.test.ts`)

Four strictly unidirectional layers:
1. `src/storage/` (Layer 1): Atomic local persistence (`sessions.json`, `preferences.json`) and `oar-voyage/3` recording/replay. No UI or host imports.
2. `src/host/` (Layer 2): Headless Node session controller (`HostController`, `LoginFlowAdapter`, `RuntimeCatalog`). Zero `@opentui/*` or `src/tui/` imports.
3. `src/projection/` (Layer 3): Pure `SessionView -> TranscriptRowDescriptor[]` projection and Solid Store incremental reconciler. Zero Node I/O, zero storage, zero `@opentui/*` imports.
4. `src/tui/` (Layer 4): `@opentui/solid` presentation components, routes, keymap, theme, and dialogs.

## Invariants
- **Runtime-agnostic TUI (Capability honesty)**: The TUI (`src/tui/`) and host (`src/host/`) must never contain agent-runtime-specific logic, heuristics, environment-variable names, or branching on `runtime.id` (e.g. `"codex"` / `"antigravity"`) outside `src/host/catalog.ts`. Always derive behavior generically from `@botiverse/oar`'s `Runtime` contract (`installedSessionCapabilities`, `ModelEntry`, and runtime/session method presence).
- **Explicit OAR subpaths**: Never import root `@botiverse/oar`; import only the exact subpath needed (`@botiverse/oar/observe`, `@botiverse/oar/capabilities`, `@botiverse/oar/brands`, etc.). Only `src/host/catalog.ts` may import `@botiverse/oar/runtimes/*`.
- **OAR-grade static discipline**: Zero `as` type assertions, zero `!` non-null assertions, zero `any`, exhaustive `switch`, explicit return types.
- **Verification gate**: Every PR must pass `CI=1 npm run check` (`typecheck` via `tsrs`, `lint` via `oxlint --type-aware --deny-warnings`, `test` via `vitest`, and `build`).
