# Architecture

RightHand has no runtime dependencies. It compiles TypeScript extensions, bundles self-contained harness files, and ships profiles, skills, and a CLI.

## Source layout

| Path | Role |
| --- | --- |
| `profiles/*.md` | Canonical persona definitions with YAML frontmatter and prompt body |
| `skills/<name>/SKILL.md` | Portable capability and SDLC skills |
| `harness/<harness>/` | Per-harness extension source, guard map, manifest, and launcher (`cmdc`, `pi`, `omp`, `opencode`) |
| `harness/common/` | Shared extension helpers: personas, aliases, commands, prompts, state, status |
| `harness/registry.js` | Discovers and resolves harness manifests and hooks |
| `harness/engine/` | Shared runtime engine used by harness extensions |
| `bin/` | `righthand` CLI: setup, update, status, doctor, switch, launch, and persona aliases |
| `guard/` | Tool guard engine, types, and per-persona policies |
| `scripts/` | Build helpers (`build-agents.js`, `bundle-harness.js`, `clean-dist.js`) and Herdr spawn scripts |
| `test/` | Plain Node validators discovered by `test/run.cjs` |
| `rules/righthand.md` | Runtime rule pointer shipped with the package |
| `persona-prompts/*.md` | Generated persona prompt bundles for main-session injection (never under root `agents/`, which plugin hosts auto-discover as subagents; edit `profiles/` and `skills/` instead) |
| `.commandcode-mod/`, `.pi-plugin/`, `.omp/`, `.opencode-plugin/` | Harness package entry shims and generated bundles |
| `dist/` | Compiled TypeScript output (generated, not source) |

Root `package.json` owns the npm package metadata: `main`, `types`, `exports`, `bin`, `files`, and native harness metadata (`commandcode.mods`, `pi.extensions`/`pi.skills`/`pi.image`, `omp.extensions`, `opencode.plugins`). `plugin.json`, `.omp-plugin/marketplace.json`, and `.agents/plugins/marketplace.json` are validated plugin manifests.

## Source vs generated

Edit source files only. Regenerate derived files with the repository scripts:

| Generated output | Source | Regenerate |
| --- | --- | --- |
| `dist/` | TypeScript under `guard/`, `harness/`, `.commandcode-mod/mods/`, `.pi-plugin/extensions/`, `.omp/extensions/`, `types/` | `npm run build` (`node scripts/clean-dist.js && tsc`) |
| `persona-prompts/*.md` and `.commandcode-mod/profiles/*.md` | `profiles/*.md` and `skills/<name>/SKILL.md` | `npm run build:agents` (`node scripts/build-agents.js`) |
| Bundles with a `// GENERATED FILE - do not edit.` header, including `.omp/extensions/righthand.ts` and OpenCode bundles under `.opencode-plugin/plugins/` | `harness/omp/extension.ts`, `harness/opencode/extension.ts`, `harness/opencode/tui.tsx` | `node scripts/bundle-harness.js` |

Check bundle drift with `node scripts/bundle-harness.js --check`; the validators also enforce it. `.pi-plugin/extensions/righthand.ts` and `.commandcode-mod/mods/righthand.ts` are thin tracked entry shims that re-export the canonical source under `harness/`.

OpenCode ships both `.js` and `.mjs` generated copies. The package has no root `"type": "module"`, so the conditional `exports` map points OpenCode at the `.mjs` files for ESM loading. The exports shape is asserted by `test/validate-packaging.cjs`.

## Change boundaries

- Shared behavior belongs in `harness/common/` or `harness/engine/`; harness-specific behavior belongs in that harness's directory.
- Keep all four harness extensions and guard maps in sync when changing shared behavior; `test/validate-harness-parity.cjs` checks parity.
- Harness-specific CLI install, update, detection, and skills behavior belongs in `harness/<harness>/manifest.js` and shared CLI helpers in `bin/`, not hardcoded in unrelated harness code.
- See [personas-skills.md](personas-skills.md), [harnesses.md](harnesses.md), and [security.md](security.md) before editing those areas.
