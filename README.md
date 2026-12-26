<div align="center">

<img src="assets/righthand-banner.png" alt="RightHand banner" width="720" />

# RightHand

**Specialist agent personas and multi-agent orchestration engine for Herdr workspaces across coding harnesses.**  
*Persona patterns adapted from Addy Osmani's [agent-skills](https://github.com/addyosmani/agent-skills). SDLC skills adapted from Matt Pocock's [skills](https://github.com/mattpocock/skills).*

[![TypeScript](https://img.shields.io/badge/TypeScript-5.3+-blue.svg)](https://www.typescriptlang.org/)
[![npm](https://img.shields.io/npm/v/@agirahman/righthand.svg)](https://www.npmjs.com/package/@agirahman/righthand)
[![Command Code](https://img.shields.io/badge/Command%20Code-Mod-purple.svg)](https://commandcode.ai/)
[![Pi](https://img.shields.io/badge/Pi-Extension-cyan.svg)](https://github.com/mario-dn/pi)
[![OpenCode](https://img.shields.io/badge/OpenCode-Plugin-green.svg)](https://opencode.ai/)
[![Oh My Pi](https://img.shields.io/badge/Oh%20My%20Pi-Extension-magenta.svg)](https://github.com/can1357/oh-my-pi)
[![Herdr](https://img.shields.io/badge/Orchestration-Herdr-orange.svg)](https://herdr.dev/)

</div>

---

## Overview

`righthand` acts as your executive second-in-command for multi-agent workflows in [Herdr](https://herdr.dev/) and standalone coding harnesses. It provides a modular persona engine and curated specialist roles designed for autonomous pair-programming, ticket-driven delegation, and workspace isolation across coding harnesses.

Instead of treating an AI agent as a generic monolith, RightHand injects targeted personas via native extensions and hooks across supported harnesses (**Command Code**, **Pi**, **OpenCode**, **Oh My Pi**) or via portable skill standards. Each persona maintains a single perspective, follows rigid output standards, and operates with clear execution boundaries.

### Architectural Principles

- **Single-Perspective Personas**: Each persona embodies a specialized engineering role with a clear evaluation lens, rigid output format, and strict execution boundaries.
- **No Recursive Persona Invocations**: Personas do not invoke other personas at runtime. Multi-agent coordination occurs at the user or palm level across Herdr tabs.
- **Ticket & Worktree Isolation**: Sub-agents communicate through explicit tickets, structured reports, and isolated git worktrees rather than unstructured shared state.
- **Dedicated Harness Folders**: Native extensions and plugins are maintained in clean, harness-specific folders (`.commandcode-mod/`, `.pi-plugin/`, `.omp/`, `.opencode-plugin/`), backed by a unified CLI and state engine.

---

## Persona Catalog

Six personas, named by hand anatomy, covering the whole delivery loop (4 `readonly`, 2 `writer`):

| Profile | Mode | Role Title | Core Focus | Output Framework / Deliverable |
|---|---|---|---|---|
| `palm` | `readonly` | Team Orchestrator | Steering the loop: clarifying and scoping, decomposing work into tickets (`T1`, `T2`), worktree lane assignment, Herdr dispatch, council verdict, integration and release gate | Ticket contract matrix, product spec, worktree plan, council verdict, merge checklist |
| `index` | `readonly` | Software Architect | Pointing the direction: requirements, module boundaries, subsystem contracts, tradeoff analysis | Architecture Decision Record (ADR), A->B->C contract path, PRD and issues |
| `pinky` | `readonly` | Scout and Blast-Radius Investigator | Reading the system before it is written: blast radius, root-cause tracing, existing test scaffolding, defect triage | Blast-radius map with `file:line`, root-cause note, scaffolding inventory, triage entry |
| `thumb` | `writer` | Builder | Building it: API contracts, database queries and migrations, CI/CD determinism, containers, secrets hygiene, general implementation | Status report, minimal file diff, pipeline impact and rollback plan, verification proof |
| `ring` | `writer` | Frontend Engineer | Shaping the interface: semantic HTML, CSS-first layout, state colocation, responsive UX, accessibility (a11y) | Component diff, keyboard/screen-reader audit, visual check proof |
| `middle` | `readonly` | Senior Code Reviewer | Guarding the gate: slice-contract validation, 5-axis code review, security audit (OWASP Top 10), web performance budgets, testing strategy, multi-model review council | Review report (P1-P4 severity) anchored to `file:line`, threat matrix, test matrix, council findings |

### Legacy names

The six personas fold in the eleven earlier ones. Old names still resolve to the
persona that absorbed them, so existing habits, scripts, and `.righthand/persona.json`
files keep working:

| Legacy name | Resolves to |
|---|---|
| `orchestrator`, `product-manager` | `palm` |
| `architect` | `index` |
| `worker`, `backend`, `devops` | `thumb` |
| `frontend` | `ring` |
| `code-reviewer`, `security-auditor`, `test-engineer`, `web-performance-auditor` | `middle` |

### Report contract

Every persona writes its result under `.righthand/` in one shape, so a coordinator and a script read all six the same way. A report or review opens with a YAML envelope holding `ticket`, `persona`, `kind` (`report` or `review`), `status` (`completed`, `partial`, `blocked`), `verdict` (`pass` or `fail`, reviews only), `commit`, and `round`. Three shared sections follow in order: `## Outcome`, `## Verification`, `## Risks & Follow-up`. Each persona then adds only its own extras, for example a blast-radius map for `pinky` or findings by severity for `middle`. The `report-and-board` skill owns the envelope; the profiles own the extras.

A ticket closes only when the board at `.righthand/tickets/<TICKET>/board.jsonl` holds a `done` event and, where a reviewer participated, a `verdict` of `pass`. A report that claims `status: completed` without its `done` event is a contract violation.

---

## Quick Setup

```bash
# 1. Install globally
npm install -g @agirahman/righthand

# 2. Set up a harness (installs the native integration, syncs skills)
righthand setup cmdc        # Command Code (runs: cmdc mods add -g @agirahman/righthand)
righthand setup pi          # Pi Coding Agent (runs: pi install npm:@agirahman/righthand)
righthand setup omp         # Oh My Pi (native plugin install: omp plugin install @agirahman/righthand)
righthand setup opencode    # OpenCode (native plugin install: opencode plugin add)
righthand setup all         # Set up every detected harness at once

# 3. Check health
righthand doctor
```

---

## Unified CLI (`righthand`)

RightHand includes a built-in CLI for managing personas and harness integrations.

```bash
# --- Persona Commands ---
righthand list                   # List all six personas + active state
righthand switch thumb           # Activate a persona
righthand switch middle          # (legacy names such as backend or code-reviewer still resolve)
righthand off                    # Deactivate persona (restore default)
righthand inject                 # Print active persona prompt to stdout
righthand init                   # Provision .righthand/ artifact folders in the current project
righthand status                 # One-liner: active persona + setup harnesses
righthand config [persona]       # Resolve dispatch harness and model for a persona
righthand launch <persona>       # Launch an agent for a persona (--print to dry-run)
righthand launch <harness> <persona>  # Pin the harness for one launch (commandcode, pi, omp, opencode)
righthand blast-radius [scope]   # Map blast radius + triage (activates pinky)
righthand council [flags]        # Multi-model council review of a diff (--print to dry-run)
# --- Setup & Maintenance ---
righthand setup <harness|all>    # Install RightHand into a harness
righthand update <harness>   # Re-sync copy files and run that harness's native update command
righthand update all         # The same for every native harness (cmdc, pi, omp, opencode)
righthand doctor                 # Health check: PATH, files, active persona

# --- Info ---
righthand -v / --version         # Print version
righthand -h / --help            # Print help
```

Active persona state is stored in `.righthand/state/active-persona.json` (per project, gitignored).

---

## Supported Harnesses & Installation

### 1. Command Code (`.commandcode-mod/`)
RightHand was originally built as a first-class Command Code mod.

- **Install via CLI** (Linux/macOS: `cmd`, Windows: `cmdc` — auto-detected):
  ```bash
  righthand setup cmdc
  # Runs internally: cmdc mods add -g @agirahman/righthand
  # and syncs the sixteen skills to ~/.commandcode/skills
  ```
- **Slash Commands in session**:
  - `/righthand` — open fuzzy picker or show active persona.
  - `/righthand <persona>` — switch persona on-the-fly.
  - `/righthand off` — restore default prompt.
- **Update after npm upgrade**: `righthand update cmdc` (runs `cmdc mods update`, which refreshes every configured Command Code package mod, then re-syncs the sixteen skills to `~/.commandcode/skills` and removes profiles of retired personas)
- **Details**: See [`.commandcode-mod/README.md`](./.commandcode-mod/README.md).
- Readonly personas are guarded by the mod: project writes are blocked, reports go under `.righthand/`. `palm` alone may also integrate and release: `git fetch`, `git rebase`, `git push` a ticket branch or a version tag, `git add`, `git commit -m`, `git tag v<version>`, `gh pr create/edit` and `gh release create/edit/delete`, plus a version-only write to `package.json` and `package-lock.json`. Still blocked for it: `git commit --amend/--no-verify` or no message, `git tag -d/-f/-e`, force and delete pushes, pushes to `main`, `gh pr merge`, `npm version` and `npm publish`.

### 2. Pi Coding Agent (`.pi-plugin/`)
Pi supports native extensions that hook agent lifecycle events.

- **Install via CLI**:
  ```bash
  righthand setup pi
  # Runs internally: pi install npm:@agirahman/righthand
  ```
- **Slash Command**:
  - `/righthand <persona>` — interactive slash command with full tab-autocomplete for all six personas.
  - `/righthand off` — clear persona.
- **Status Indicator**: Displays current persona badge in the Pi UI status bar.
- **Update after npm upgrade**: `righthand update pi` (runs `pi update npm:@agirahman/righthand`).
- **Details**: See [`.pi-plugin/README.md`](./.pi-plugin/README.md).

### 3. Oh My Pi (`.omp/`)
Oh My Pi loads the RightHand extension from the installed package through its `omp.extensions` metadata, so no extension files are copied into the home tree.

- **Setup** (invokes OMP's native plugin installer):
  ```bash
  righthand setup omp
  # Runs internally: omp plugin install @agirahman/righthand
  # and retires any stale copy-era extension with a .bak- backup
  ```
- **Behavior**: Hooks `before_agent_start` and registers `/righthand` with an interactive picker. Skills stay synced to OMP's active agent tree: `~/.omp/agent/skills` by default, `$PI_CONFIG_DIR/agent/skills` when `$PI_CONFIG_DIR` is a folder name under home, `profiles/<profile>/agent/skills` when `$OMP_PROFILE` or `$PI_PROFILE` selects a profile, and `$PI_CODING_AGENT_DIR/skills` otherwise. Both setup and update retire stale copy-era extensions in those locations with a `.bak-` backup.
- **Update after npm upgrade**: `righthand update omp` (runs `omp plugin upgrade @agirahman/righthand`; only when OMP detects the installed plugin).
- **Details**: See [`.omp/README.md`](./.omp/README.md).

### 4. OpenCode (`.opencode-plugin/`)
OpenCode uses the native `@opencode/plugin` and `@opencode/plugin/tui` APIs.

- **Setup** (invokes OpenCode's native plugin installer — no plugin files are copied):
  ```bash
  righthand setup opencode
  # Runs internally: opencode plugin add @agirahman/righthand@latest
  ```
- **Native plugin package**: the generated bundles in `.opencode-plugin/plugins/righthand/` are shipped through the package's conditional exports (root default → `index.mjs`, `./tui` → `tui.mjs`) and are loaded when OpenCode installs the plugin:
  - `righthand/index.mjs` — injects active persona into system prompt on every session context event (hooks `session.hook("context")`).
  - `righthand/tui.mjs` — registers native `/righthand` slash command with interactive persona picker, footer status indicator, and toast notifications. State is stored per session in `~/.local/state/opencode/righthand.json`.
- **Skills** remain synced to the OpenCode config directory after setup.
- **Old plugin copies**: `righthand setup opencode` and `righthand update opencode` retire copy-era entries in the OpenCode config root (`plugins/righthand-server.js`, `plugins/righthand-tui.js`, `plugins/righthand/`, and `plugins/righthand-profiles/`) with a `.bak-` backup. Copy-era files in a project-local `.opencode/` are still not removed automatically; remove them manually if you want them gone. If OpenCode briefly reports a freshly installed plugin as "Plugin is not configured" during update, RightHand retries the update with backoff.
- **Slash Command**: `/righthand <persona>` | `/righthand off` | `/righthand list` | `/righthand` (picker)
- **Update after npm upgrade**: `righthand update opencode` (updates the package target recorded in OpenCode config).
- **Details**: See [`.opencode-plugin/README.md`](./.opencode-plugin/README.md).

### 5. Codex CLI (`codex`)
Codex installs RightHand as a native plugin through its marketplace system; the package ships the plugin surface directly (`.codex-plugin/plugin.json`, root `plugin.json`, `hooks/`), so no files are copied into the Codex home.

- **Setup** (invokes Codex's native plugin installer; works from a git or npm-installed root):
  ```bash
  righthand setup codex
  # Runs internally: codex plugin marketplace add <package root>
  # then:          codex plugin add righthand@righthand
  ```
- **Behavior**: The `SessionStart` hook injects the persona context from `.righthand/state/active-persona.json` in the cwd (`righthand switch` writes it persistently; `righthand launch codex <persona>` writes it for the session and restores it on exit because Codex strips custom env vars from hook processes), and the `PreToolUse` hook enforces the readonly guard for readonly personas, denying mutating tool calls outside `.righthand/` and the scratchpad. Persona switching is through `righthand switch`, `righthand launch codex <persona>`, or the bundled skills; there is no in-session slash command. Codex requires hook trust: interactive sessions prompt once per hook, and automated verification uses `codex --dangerously-bypass-hook-trust`.
- **Skills** ship in the package and are discovered from the plugin root's `skills/` tree (no separate sync step; they ride along with the plugin install).
- **Update after npm upgrade**: `righthand update codex` (refreshes the marketplace — `codex plugin marketplace upgrade righthand` for git sources, remove-and-re-add for local sources — then reinstalls the plugin).
- **Details**: See [`docs/agent-rules/harnesses.md`](./docs/agent-rules/harnesses.md) (Codex section).

### 6. Antigravity (`agy`)
Antigravity installs RightHand as a native plugin by copying the package into `~/.gemini/config/plugins/righthand`, where its skills are discovered from the plugin root and the active persona is injected into the main session rather than registered as a subagent.

- **Setup** (invokes Antigravity's native plugin installer; works from a git or npm-installed root):
  ```bash
  righthand setup antigravity
  # Runs internally: agy plugin install <package root>
  # then:            agy plugin enable righthand
  ```
- **Behavior**: The `SessionStart` hook injects the active persona prompt from `.righthand/state/active-persona.json` in the payload's cwd (`righthand switch` writes it persistently; `righthand launch antigravity <persona>` writes it for the session and restores it when `agy` exits), and the `PreToolUse` hook enforces the readonly guard for readonly personas, denying mutating tool calls outside `.righthand/` and the scratchpad. Antigravity fails open on unrecognized hook output, so unwired events stay silent; an unusable tool payload is denied explicitly only while a readonly persona is active.
- **Skills** ship in the package and are discovered from the installed plugin root (no separate sync step; they ride along with the plugin install). The package ships no root `agents/` tree, so the personas stay in the main session instead of appearing as subagents.
- **Update after npm upgrade**: `righthand update antigravity` (reinstalls over the live plugin copy, then re-asserts enable).
- **Details**: See [`docs/agent-rules/harnesses.md`](./docs/agent-rules/harnesses.md) (Antigravity section).

### 7. Claude Code (`claude`)
Claude Code installs RightHand through its native plugin marketplace; the package ships the plugin surface directly (`.claude-plugin/plugin.json` and `marketplace.json`, `hooks/`), so no files are copied into the Claude home.

- **Setup** (invokes Claude Code's native plugin installer; works from a git or npm-installed root):
  ```bash
  righthand setup claude
  # Runs internally: claude plugin marketplace add <package root>
  # then:            claude plugin install righthand@righthand
  ```
- **Behavior**: The `SessionStart` hook injects the active persona prompt from `.righthand/state/active-persona.json` in the payload's cwd (`righthand switch` writes it persistently; `righthand launch claude <persona>` writes it for the session and restores it when `claude` exits), and the `PreToolUse` hook enforces the readonly guard for readonly personas, denying mutating tool calls outside `.righthand/` and the scratchpad; an unusable tool payload is denied explicitly. There is no in-session slash command; persona switching is through `righthand switch`, `righthand launch claude <persona>`, or the bundled skills.
- **Skills** ship in the package and are discovered from the installed plugin root's `skills/` tree (no separate sync step; they ride along with the plugin install).
- **Update after npm upgrade**: `righthand update claude` (removes and re-adds the local marketplace source, then reinstalls the plugin).
- **Details**: See [`docs/agent-rules/harnesses.md`](./docs/agent-rules/harnesses.md) (Claude Code section).

### 8. Cross-Harness Portable Skills (`skills/`)
For the seven supported harnesses (Command Code, Pi, Oh My Pi, OpenCode, Codex CLI, Antigravity, Claude Code):

- Skills are available under `skills/<name>/SKILL.md` in two layers: the capability skills (`code-review`, `dispatch`, `verification`, and the rest) and the SDLC skills (`grill-me`, `write-a-prd`, `prd-to-issues`, `tdd`, `triage-issue`, `improve-codebase-architecture`).
- Personas are defined in `profiles/<name>.md` and reference capabilities from their `skills:` field. A profile plus its skills must stay within the 400-line prompt budget enforced by `npm test`.
- `righthand blast-radius <scope>` activates `pinky` and prints the reconnaissance directive for mapping a change's blast radius before any code is written.
- Compatible plugin manifests are included: `.omp-plugin/` and `.agents/`.

---

## Herdr Multi-Agent Orchestration

[Herdr](https://herdr.dev/) is an orchestration platform and multi-agent workspace manager that allows developers to run, supervise, and coordinate multiple AI coding agents in parallel tabs across dedicated workspaces.

### Worktree Isolation for Writer Personas

To prevent merge conflicts when multiple agents work simultaneously on the same repository, writer roles (`thumb`, `ring`) must operate in isolated, ticket-prefixed git worktrees:

```bash
# Lanes live outside the repository, under Herdr's worktree root.
herdr worktree create --cwd . --branch T1-auth-api --base main --label thumb-T1
```

Readonly roles (`palm`, `index`, `pinky`, `middle`) inspect the main working tree directly without spawning worktree branches.

### Automated Tab Spawning

Helper scripts automate creating Herdr workspace tabs and provisioning ticket worktrees:

#### PowerShell (`scripts/herdr-spawn.ps1`)
```powershell
.\scripts\herdr-spawn.ps1 -Workspace "w1" -Role "thumb" -Ticket "T1" -Description "auth-api"
```

#### POSIX Shell (`scripts/herdr-spawn.sh`)
```bash
./scripts/herdr-spawn.sh w1 thumb T1 auth-api
```

### Per-persona dispatch model and harness

Dispatch harness and model are resolved per persona from `<main checkout>/.righthand/persona.json` (optional, local only). Inspect with `righthand config [persona]`. All seven supported harnesses are dispatch targets: `commandcode`, `pi`, `omp`, `opencode`, `codex`, `antigravity`, and `claude` (a codex launch runs the bare `codex` TUI, `codex -m <model>` when a model resolves, or `codex exec <prompt>` when a prompt is configured; the persona is handed to `SessionStart` through `.righthand/state/active-persona.json`, which a codex launch writes for the session and restores on exit because Codex strips custom env vars from hook processes; an antigravity launch runs the bare `agy` TUI, adding `--model <model>` when a model resolves and `-p <prompt>` when a prompt is configured; the persona is not passed through `--agent` because Antigravity custom agents are subagent definitions that run read-only without a `tools` list, so the persona state file is written for the session and restored on exit for the host-spawned hooks instead; a claude launch runs the bare `claude` TUI, adding `--model <model>` when a model resolves and `-p <prompt>` when a prompt is configured; the persona travels through the state file and `RIGHTHAND_PERSONA`, which the launch writes for the session and restores on exit because Claude Code hook processes do not inherit launch environment). `righthand launch <harness> <persona>` pins one for a single launch without touching the file, and `righthand launch <persona> --print` shows the exact argv it would run. A persona entry may carry an optional `models` map keyed by dispatch harness (`{"thumb":{"harness":"commandcode","model":"<cmdc id>","models":{"pi":"<pi id>"}}}`); a launch pinned to a harness other than the configured one uses that harness's entry, or omits the model flag when none is present, and never forwards the configured harness's model cross-harness. The resolved model is passed through untouched, so it must be an id the target harness accepts; discover available ids with `cmdc --list-models`.

---

## Testing & Validation

```bash
# Validate all persona profiles, cross-harness skills, and plugin manifests
npm test

# Typecheck TypeScript across all harness extensions
npm run typecheck

# Build compiled output to dist/
npm run build
```

Validators are discovered from `test/validate-*.cjs` and run by `test/run.cjs`.

---

## Contributing

Contributions are welcome! Please read our [CONTRIBUTING.md](./CONTRIBUTING.md) for details on our code style, persona frontmatter specifications, and testing workflow.

---

## License

RightHand is licensed under the [MIT License](./LICENSE).
