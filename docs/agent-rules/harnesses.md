# Harnesses and lifecycle

Four harnesses are supported: Command Code (`cmdc`, alias `commandcode`), Pi (`pi`), Oh-My-Pi (`omp`), and OpenCode (`opencode`). Each native install is owned by the harness's own package manager; the CLI invokes it instead of copying plugin files.

## Manifest-driven lifecycle

`harness/registry.js` loads `harness/<key>/manifest.js`. A manifest declares its identity and native behavior: install/update command and arguments, path check, legacy files to retire, status and doctor detection, `updatePlan` (exact update argv or skip reason), and optional `skillsTarget`. Shared CLI logic lives in `bin/righthand.js`, `bin/harness.js`, and `bin/doctor-checks.js`.

Current native commands:

| Harness | Setup command | Update command | Detection | Skills target |
| --- | --- | --- | --- | --- |
| `cmdc` | `cmdc mods add -g @agirahman/righthand` | `cmdc mods update` | `cmdc mods list` | `~/.commandcode/skills` |
| `pi` | `pi install npm:@agirahman/righthand` | `pi update npm:@agirahman/righthand` | `pi list` plus installed `package.json` | bundled package `skills` |
| `omp` | `omp plugin install @agirahman/righthand` | `omp plugin upgrade @agirahman/righthand` | `omp plugin list --json` | active OMP agent tree (`PI_CONFIG_DIR` or `~/.omp`) `agent/skills` |
| `opencode` | `opencode plugin add @agirahman/righthand@latest` | `opencode plugin update <recorded target>` | OpenCode config file (`plugin` or `plugins`) | active config root `skills` |

OpenCode config resolution checks `OPENCODE_CONFIG_DIR`, then an absolute `XDG_CONFIG_HOME` (`opencode/`), then `~/.config/opencode/`, and supports `opencode.json`, `opencode.jsonc`, `.opencode/opencode.json`, and `.opencode/opencode.jsonc` with JSONC comments and trailing commas. It accepts v1 `plugin` and v2 `plugins` entries as either a package string or an object with `package`, preserves a pinned recorded target on update, and rejects shell-injectable targets before constructing update argv.

## CLI behavior

- `righthand setup <harness>` runs the native installer, retires legacy copy files by renaming them with a `.bak-<timestamp>` suffix, syncs skills for the harness, and cleans retired profiles. `setup all` does this for every harness.
- `righthand update <harness>` runs the harness's native update through its manifest `updatePlan`, skipping with guidance when the harness install is not detected, then syncs skills/cleanup. `update all` runs every native harness. Bare `righthand update` only re-syncs copy-based harness files and never updates native harnesses.
- `righthand status` reports the active persona and per-harness install/configuration state.
- `righthand doctor` reports package health, persona config, skills, and harness availability/version drift. `--strict` fails only for real health failures such as an unparseable persona config, unsupported harness in config, missing or stale skills, or mod version drift. Optional "not set up" and missing persona config lines are informational. Config validation must stay out of `npm test`, which never reads user-owned data.

## Packaging metadata

Root `package.json` carries the metadata each harness reads: `main`/`exports`/`bin`/`files`, `commandcode.mods`, `pi.extensions`/`pi.skills`/`pi.image`, `omp.extensions`, and `opencode.plugins`. OpenCode's `exports` default and `./tui` paths point at the generated `.mjs` bundles; the package deliberately has no root `"type": "module"`. Legacy paths retired by setup include OpenCode `plugins/righthand-server.js`, `plugins/righthand-tui.js`, `plugins/righthand`, `plugins/righthand-profiles`, and OMP `agent/extensions/righthand.ts` (under `PI_CONFIG_DIR` or `~/.omp`).

Update `test/validate-packaging.cjs` alongside any packaging metadata change. Native CLI behavior is covered by `test/validate-native-cli.cjs`, `test/validate-opencode-cli.cjs`, `test/validate-omp.cjs`, `test/validate-pi.cjs`, `test/validate-doctor.cjs`, `test/validate-harness-parity.cjs`, and `test/validate-bundles.cjs`.
