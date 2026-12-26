// Antigravity CLI tool mapping for the shared readonly guard (guard/engine.ts).
//
// Antigravity's native file tools already use the engine's default spellings
// (`read_file`, `write_file`, `edit_file`), so no tool aliasing is needed.
// The shell tool is `run_command` (its argument is `CommandLine`); the
// generic `shell`/`powershell`/`bash` names are kept so tool calls emitted by
// harness agents are classified the same way on every platform. MCP tools
// keep their own names and hit the engine's unknown-tool fail-closed path.

import type { HarnessGuardMap } from '../../guard/types.js';

export const antigravityGuardMap: HarnessGuardMap = {
  toolAliases: {},
  shellTools: ['run_command', 'shell', 'powershell', 'bash'],
  shellKind: process.platform === 'win32' ? 'powershell' : 'posix',
};
