# Security and the tool guard

The guard is an accident-protection layer for agent tool calls. It is not an OS sandbox, container, or permission boundary. Do not rely on it to isolate untrusted code, secrets, or hostile input.

## Where it lives

- `guard/engine.ts`: evaluates tool calls against a persona policy and shell rules. It fails closed on malformed or unknown mutating shell input.
- `guard/types.ts`: guard context, decision, and persona policy types.
- `guard/personas/*.guard.ts`: per-persona policies (`readonly-base.ts`, `palm.guard.ts`, `index.guard.ts`, `middle.guard.ts`, `pinky.guard.ts`, `thumb.guard.ts`, `ring.guard.ts`).
- `harness/<harness>/guard-map.ts`: maps each harness's tool names, shell tools, and shell-kind detection into the shared engine.

Readonly personas (`palm`, `index`, `pinky`, `middle`) may write only inside `.righthand/` and configured scratch directories; writes to implementation files are blocked. The shell guard blocks inline evaluation flags, interpreter scripts outside allowed roots, mutating package commands, file mutations outside allowed roots, non-read git commands, mutating `gh` commands, and shell wrappers that hide mutations. Unknown mutating shell input is blocked rather than allowed.

The privileged release policy (`guard/personas/palm.guard.ts`) allows the operations needed to integrate and release: git integration/commit/tag, `gh pr edit` and `gh release`, version-only writes to root `package.json` and `package-lock.json`, and repo-root scripts. It still blocks force pushes, pushes to the default branch, history-rewriting flags such as amend/no-verify, and PR merge/close or repository surgery. This runtime capability does not override the repository workflow rule that contributor work stops at an open pull request; see [workflow.md](workflow.md).

## CLI input and secrets

The CLI passes data to native harness commands, so boundaries matter:

- Validate recorded package targets before constructing update argv. The OpenCode manifest allows only `@agirahman/righthand` with an optional version suffix of safe characters; do not pass arbitrary config strings into a shell command.
- Parse OpenCode config as JSONC (comments and trailing commas) and treat unreadable config as an explicit error. Do not swallow errors or silently skip a broken setup/update.
- Do not read, log, copy, or commit secrets and tokens. Automated tests use temporary directories and fake CLI shims, never the user's real harness config.
- Keep `shell` usage narrow and pass fixed argument arrays where possible; never interpolate untrusted values into commands.

## Changing the guard

- Add or change policy fields in `guard/types.ts` and the relevant `guard/personas/*.guard.ts` files; keep `readonlyBase()` as the restrictive default.
- If a harness exposes new tool names or shell wrappers, update that harness's `guard-map.ts` so calls cannot bypass evaluation.
- Never add a broad allowlist, disable fail-closed parsing, or weaken a test just to make a call pass. Narrow the requested capability instead.
- Covered by `test/validate-guard-personas.cjs`, `test/validate-guard-maps.cjs`, `test/validate-engine-capabilities.cjs`, and `test/validate-readonly.cjs`. Verify both denied mutations and allowed readonly operations after changes.

Report suspected guard bypasses with the exact tool name, arguments, persona, and expected versus actual decision.
