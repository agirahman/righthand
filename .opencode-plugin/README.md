# RightHand for OpenCode

Native integration for [OpenCode](https://github.com/opencode-ai/opencode).

## Features
- **Native Plugin**: the generated bundles live in `.opencode-plugin/plugins/righthand/` (server in `index.js`/`index.mjs`, TUI in `tui.js`/`tui.mjs`); the `.mjs` copies are what OpenCode loads through the package's conditional exports (root default → `index.mjs`, `./tui` → `tui.mjs`)
- **Session Injection**: Automatically injects active persona into OpenCode sessions
- **CLI Sync**: Shares persistent state in `.righthand/state/active-persona.json` with the `righthand` CLI
- **Headless & Interactive**: Works seamlessly in both `opencode run` and interactive sessions

## Setup via CLI

`righthand setup opencode` invokes OpenCode's native plugin installer instead of copying plugin files:

```bash
righthand setup opencode    # runs: opencode plugin add @agirahman/righthand@latest
righthand update opencode    # updates the package target recorded in OpenCode config
```

Skills remain synced to the OpenCode config directory after setup. Plugin directories that older releases copied into `.opencode/` or `~/.config/opencode/plugins/` are not removed automatically by the native install.

## Usage via CLI
```bash
righthand switch thumb
righthand list
righthand off
```

## Running with OpenCode CLI
Prepend the active persona into your OpenCode prompt or workflow:
```bash
# Set persona
righthand switch thumb

# Run with injected persona context
opencode run "$(righthand inject) Help me design the REST API endpoints"
```
