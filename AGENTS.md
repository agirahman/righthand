# RightHand agent guide

RightHand ships specialist personas, portable skills, and harness plugins for seven coding harnesses: Command Code (`cmdc`), Pi (`pi`), Oh-My-Pi (`omp`), OpenCode (`opencode`), Codex CLI (`codex`), Antigravity (`agy`), and Claude Code (`claude`).

Read this file first. Open the matching document below before touching an area of the repo; do not load all of them by default.

## Core rules

- Never commit to `main`. Use a `feat/*`, `fix/*`, or `chore/*` branch.
- Make the smallest change that works. Do not add dependencies or refactor unrelated code without agreement.
- Do not edit generated output or `node_modules/` by hand. Edit the source and regenerate it (see `docs/agent-rules/architecture.md`).
- Before committing, run `npm test`, `npm run typecheck`, and `npm run build`. Every behavior change needs a test or reproducible verification evidence.
- Development stops at an open pull request. Do not merge, close, or review-approve a PR, and do not bump versions, tag, publish, or create releases.
- Only edit `profiles/<name>.md` as the persona source; keep harness extensions and shared code in sync across all seven harnesses.

## Reference docs

| Read when | Document |
| --- | --- |
| Starting work, branching, committing, opening or integrating a PR | [docs/agent-rules/workflow.md](docs/agent-rules/workflow.md) |
| Finding code, source-vs-generated files, build layout | [docs/agent-rules/architecture.md](docs/agent-rules/architecture.md) |
| Choosing checks, adding a validator, understanding CI | [docs/agent-rules/verification.md](docs/agent-rules/verification.md) |
| Editing personas, skills, aliases, or profile sync | [docs/agent-rules/personas-skills.md](docs/agent-rules/personas-skills.md) |
| Editing manifests, CLI setup/update/status/doctor, packaging | [docs/agent-rules/harnesses.md](docs/agent-rules/harnesses.md) |
| Changing the guard, readonly policies, or shell restrictions | [docs/agent-rules/security.md](docs/agent-rules/security.md) |

Runtime persona rules live in `rules/righthand.md`.
