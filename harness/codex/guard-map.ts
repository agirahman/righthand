// Codex CLI tool mapping for the shared readonly guard (guard/engine.ts).
//
// Codex exposes an `apply_patch` tool for file edits and a shell tool for
// command execution. The shell tool's `tool_name` has shown up as `shell` in
// the pstack codex-tools probe and as `Bash` in the Codex 0.174.0 hook
// probes, so the map recognizes every observed spelling plus the generic
// shell/powershell/bash names (MCP tools keep their own names and hit the
// engine's unknown-tool fail-closed path). `apply_patch` carries no
// `file_path`/`path` input, so the engine's write branch refuses it via the
// "write input was unusable" reason rather than guessing the target — the
// documented codex guard limitation.

import type { HarnessGuardMap } from '../../guard/types.js';

export const codexGuardMap: HarnessGuardMap = {
  toolAliases: {
    apply_patch: 'write_file',
  },
  shellTools: ['shell', 'Bash', 'bash', 'powershell'],
  shellKind: process.platform === 'win32' ? 'powershell' : 'posix',
};
