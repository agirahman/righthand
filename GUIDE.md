# RightHand — Cross-harness install guide

RightHand personas are portable skills. Each harness has its own install path. Use **one** route; adding more gives you overlapping copies.

## Routes overview

| Route | Best for |
|---|---|
| Native plugin install | OpenCode (`righthand setup opencode`) |
| Native plugin install | Oh My Pi (`righthand setup omp`) |
| Native mod install | Command Code (`righthand setup cmdc`) |
| Pi package | Pi (`righthand setup pi`) |
| Git clone | Any harness that reads repo skills |

## Native plugin installs

- **Oh My Pi**: `righthand setup omp` runs `omp plugin install @agirahman/righthand`; OMP loads the extension from the package's `omp.extensions` metadata. The older plugin-door route (`omp plugin marketplace add agirahman/righthand`; `omp plugin install righthand@righthand`) still works and is detected the same way.
- **OpenCode**: `righthand setup opencode` runs `opencode plugin add @agirahman/righthand@latest`.
- **Command Code**: `righthand setup cmdc` runs `cmdc mods add -g @agirahman/righthand`.
- **Pi**: `righthand setup pi` runs `pi install npm:@agirahman/righthand`.

Updates: `righthand update <harness>` runs the harness's own native update command — `cmdc mods update` (refreshes every configured Command Code mod), `pi update npm:@agirahman/righthand`, `omp plugin upgrade @agirahman/righthand`, or `opencode plugin update <recorded target>` — and `righthand update all` does this for every native harness at once. A bare `righthand update` only re-syncs copy-based files. Removal: use each harness's uninstall command.

## Pi (package)

```
pi install npm:@agirahman/righthand
```

Reads `pi.skills` from `package.json`. Update with `pi update npm:@agirahman/righthand` (`righthand update pi` runs the same).

## Shared-folder install

For harnesses scanning `.agents/skills/`, clone the repo and symlink/copy `skills/` into `.agents/skills/` (or project-specific skills folder). Activate via skill request:

```
cd /path/to/project
git clone https://github.com/agirahman/righthand righthand
# copy skills (or use a symlink)
cp -r righthand/skills .agents/skills/  # Unix
```

On Windows use `Copy-Item -Recurse`.

## Git-clone deep install

1. Clone the repo.
2. Launch your harness inside the repo directory (verify it reads the root skills).

## Usage modes

- Native `/righthand` slash commands and interactive persona switching are supported in **Command Code**, **Pi**, **Oh My Pi**, **OpenCode**, and via the **RightHand CLI** (`righthand switch <persona>`). **Codex CLI**, **Antigravity CLI**, and **Claude Code** have no slash-command or model-registry API: personas reach their sessions through the bundled skills, the active-persona state file, or the same CLI/env-var switch.
- In any of those seven harnesses, a persona can also be activated by skill request: *"Act as righthand-thumb"* or *"Use the righthand-palm skill"*. Legacy names such as backend or orchestrator still resolve to the persona that absorbed them.
- Writer personas should run in isolated lanes created by Herdr outside this repository, using `scripts/herdr-spawn.*`.

## Per-persona dispatch model and harness

Dispatch harness and model are resolved per persona from `<main checkout>/.righthand/persona.json` (optional, local only). Use `righthand config [persona]` to inspect the resolved values. All seven supported harnesses are dispatch targets: `commandcode`, `pi`, `omp`, `opencode`, `codex`, `antigravity`, and `claude` (a codex launch runs `codex -m <model>`, or `codex exec <prompt>` when a prompt is configured; the persona is handed over through the cwd state file that the plugin hook reads, briefly written and restored by the launch because Codex strips custom env vars from hook processes; an antigravity launch runs the bare `agy` TUI, adds `--model <model>` when a model resolves, and `-p <prompt>` when a prompt is configured. The persona is not passed through `--agent` because Antigravity custom agents are subagent definitions that run read-only without a `tools` list, so the state file is written for the session and restored when `agy` exits, since host-spawned hook processes may not inherit launch environment; a claude launch runs the bare `claude` TUI, adds `--model <model>` when a model resolves, and `-p <prompt>` when a prompt is configured, and the persona travels through the state file and `RIGHTHAND_PERSONA`, which the launch writes for the session and restores when `claude` exits, since host-spawned hook processes may not inherit launch environment). A persona entry may also carry an optional `models` map keyed by dispatch harness, so a launch pinned to a different harness uses that harness's own model id instead of the commandcode-only one:

```json
{
  "personas": {
    "thumb": {
      "harness": "commandcode",
      "model": "9router-bili/cmc/deepseek/deepseek-v4.1-flash",
      "models": { "pi": "9router/agness/agnes-2.5-flash" }
    }
  }
}
```

`models` keys must be one of the seven supported harnesses and values must be non-empty model ids. The resolved model is passed through untouched, so it must be an id the target harness accepts; discover available ids with `cmdc --list-models` (or `codex`'s model list for codex launches).

### Launching a persona

Preview the command without running it:

    righthand launch thumb --print

Then run it for real in a lane:

    righthand launch thumb --cwd <lane>

Pin a harness for a single launch without editing `persona.json`. All seven supported harnesses are launch targets:

    righthand launch pi thumb --cwd <lane>
    righthand launch omp thumb --cwd <lane>
    righthand launch opencode thumb --cwd <lane>
    righthand launch codex thumb --cwd <lane>
    righthand launch antigravity thumb --cwd <lane>
    righthand launch claude thumb --cwd <lane>

A Pi launch spawns `pi --approve` plus `--model <model>` only when the resolved model is non-empty, and injects the persona through `RIGHTHAND_PERSONA` in the child process environment. An OMP launch spawns `omp -e <absolute path to .omp/extensions/righthand.ts>` with the same env var and adds `--model=<id>` when an OMP model resolves. An OpenCode launch spawns the bare `opencode` TUI when nothing is forwarded, and `opencode run -m <model> --auto` when a model resolves, because OpenCode accepts a model only on its `run` subcommand. A Codex launch spawns the bare `codex` TUI when nothing is forwarded, `codex -m <model>` when a model resolves, and `codex exec <prompt> [-m <model>]` when a prompt is configured (the council engine's mode); it writes `.righthand/state/active-persona.json` for the session and restores the previous state when Codex exits, because Codex strips custom env vars from hook processes. An Antigravity launch spawns the bare `agy` TUI, adds `--model <model>` when a model resolves, and `-p <prompt>` when a prompt is configured (the council engine's mode). The persona is not passed through `--agent`, because Antigravity custom agents are subagent definitions that run read-only without a `tools` list. It writes the same state file for the session and restores it when `agy` exits, because host-spawned hook processes may not inherit launch environment. A Claude Code launch spawns the bare `claude` TUI, adds `--model <model>` when a model resolves, and `-p <prompt>` when a prompt is configured (the council engine's mode); it writes the same state file for the session and restores it when `claude` exits, because host-spawned hook processes may not inherit launch environment. Pi reads that variable before the state file, so a dispatched process keeps the persona the dispatcher chose. When the launch is pinned to a harness other than the persona's configured one, the model comes from `models[<harness>]` if present, otherwise the flag is omitted and Pi uses its own default; a commandcode model id is never forwarded to Pi. `righthand launch pi thumb --print` prints the command line followed by an `env: RIGHTHAND_PERSONA=thumb` line.

## Readonly enforcement

Readonly personas (palm, index, pinky, middle) cannot modify the project. The Command Code mod and the shared readonly guard (run in-process by the Command Code mod and through each harness's hook or extension — Pi, Oh My Pi, OpenCode, the Codex CLI `PreToolUse` hook, the Antigravity `PreToolUse` hook, and the Claude Code `PreToolUse` hook) block file writes and edits, and shell commands that mutate files, outside `.righthand/` and the session scratchpad. Read-only commands are allowed: inspection (`git status`, `git log`, `git diff`, `git tag --list`, `git worktree list`, `git branch --list`, `git remote -v`, `git stash list`), evaluation that only prints (`node -p`, `node --print`), and test runners such as `npm test`. Shell commands are parsed into segments, so a write aimed at `.righthand/` or the scratchpad is allowed while the same verb aimed at the project is refused. Reports and reviews go under `.righthand/tickets/<ID>/reports/` or `.righthand/tickets/<ID>/reviews/`, each opening with the `report-and-board` envelope and the three shared sections. The guard stops accidents and ordinary violations; it is not a sandbox, and a deliberately evasive shell command can still write.

## Verification

After install, list available skills (harness UI or CLI). You should see the capability modules under `skills/`.

For Command Code, `righthand setup cmdc` and `righthand update cmdc` also sync the sixteen skills into `~/.commandcode/skills`, leaving any unrelated skill directory untouched. OMP and OpenCode `setup` and `update` sync the sixteen skills into their own active config trees, and Pi loads the skills bundled in its package.

## Artifact folders

`righthand init` provisions `.righthand/tickets/`, `.righthand/skills/`, `.righthand/state/`, `.righthand/prd/`, `.righthand/tasks/`, `.righthand/triage/`, `.righthand/architecture/`, and `.righthand/council/`. Each persona writes into its own folder: the PRD and the ADR for `index`, the triage entry for `pinky`, the review and the council report for `middle`, and the ticket report for whoever owned the slice.

## Integration flow

Branch from a fresh `origin/main`, commit in small units, rebase before pushing, push with `--force-with-lease`, and keep one pull request to one concern. Full steps live in `skills/integration-flow/SKILL.md`.

## Troubleshooting

`righthand doctor` checks harness availability, package health, the project persona config at `.righthand/persona.json`, the installed Command Code mod and its version, and the sixteen skills in each active harness tree (Command Code `~/.commandcode/skills`, the active OMP agent tree, the OpenCode config directory, and Pi's bundled package skills). With `--strict`, the command exits 1 only for real health failures: an unparseable persona config, an unsupported harness in the config, missing or stale capability skills, or mod version drift. Informational lines such as a harness not set up here or a missing persona config do not fail strict. Config validation is intentionally not part of `npm test`, because `npm test` must never read or require user-owned data.

## Known limitations

- Multi-agent tab orchestration relies on Herdr workspace tabs and `herdr-spawn.*` scripts.
