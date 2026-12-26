// Claude Code tool mapping for the shared readonly guard (guard/engine.ts).
//
// Claude Code's native write tools are `Write` and `Edit` (`MultiEdit`
// is the legacy edit alias; `NotebookEdit` mutates notebook files), so the
// map points them at the engine's write/edit spellings. Native read tools
// (`Read`, `Grep`, `Glob`) must be mapped too: their inputs commonly carry
// `file_path` or `path`, which the engine's unknown-tool fallback refuses. The shell tool has
// shown up as `Bash` on every platform and `PowerShell` in Windows probes,
// so the map recognizes both spellings plus the generic shell/powershell/bash
// names; MCP tools keep their own names and hit the engine's unknown-tool
// fail-closed path.
import type { HarnessGuardMap } from '../../guard/types.js';

export const claudeGuardMap: HarnessGuardMap = {
  toolAliases: {
    Read: 'read_file',
    Grep: 'grep',
    Glob: 'glob',
    Write: 'write_file',
    Edit: 'edit_file',
    MultiEdit: 'edit_file',
    NotebookEdit: 'write_file',
  },
  shellTools: ['Bash', 'PowerShell', 'shell', 'powershell', 'bash'],
  shellKind: process.platform === 'win32' ? 'powershell' : 'posix',
};
