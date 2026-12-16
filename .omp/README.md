# RightHand for Oh My Pi (OMP)

Native integration for [Oh My Pi](https://github.com/canisminor-hex/oh-my-pi).

## Features
- **Native Extension**: Located at `.omp/extensions/righthand.ts`
- **Auto-discovery**: OMP auto-discovers extensions inside `<cwd>/.omp/extensions/`
- **Dynamic Slash Command**: `/righthand` with autocomplete for all six personas, `/righthand list`, and `/righthand off`
- **Automatic Context Injection**: Injects active persona into `systemPromptOptions.sections.righthand` before agent start
- **Status Indicator**: Shows active persona in OMP's status bar via `ctx.ui.setStatus`
- **CLI Sync**: Shares persistent state in `.righthand/state/active-persona.json` with the `righthand` CLI

## Setup

### Option 1: Native plugin install (recommended)
```bash
omp plugin install @agirahman/righthand
```
OMP installs the npm package and loads `.omp/extensions/righthand.ts` from the package's `omp.extensions` metadata. `righthand setup omp` runs this installer and retires any stale copy-era extension. Update later with:
```bash
omp plugin upgrade @agirahman/righthand
```
`righthand update omp` runs the same upgrade when OMP detects the installed plugin.

### Option 2: Project-local (Auto-discovered)
OMP automatically loads `.omp/extensions/righthand.ts` when running in this repository directory.

### Option 3: Explicit flag
```bash
omp -e .omp/extensions/righthand.ts
```

### Legacy: Global copy
Earlier releases copied `.omp/extensions/righthand.ts` to `~/.omp/agent/extensions/righthand.ts`. A native plugin install retires that file with a `.bak-` backup on `righthand setup omp`; remove it manually otherwise so OMP never loads the same RightHand code twice.

## Usage in OMP
- `/righthand` or `/righthand list` — Open interactive picker to choose a persona
- `/righthand thumb` — Switch to the `thumb` persona
- `/righthand off` — Deactivate active persona

## Usage via CLI
```bash
righthand switch thumb
righthand list
righthand off
```

Headless run:

```bash
omp -p "$(righthand inject) <task>" --cwd <lane>
```
