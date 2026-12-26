// Claude Code tool mapping for the shared readonly guard (guard/engine.ts).
//
// Claude Code's 2026 native write tools are `Write` and `Edit` (`MultiEdit`
// is the legacy edit alias; `NotebookEdit` mutates notebook files), so the
// map points them at the engine's write/edit spellings. The shell tool has
// shown up as `Bash` on every platform and `PowerShell` in Windows probes,
// so the map recognizes both spellings plus the generic shell/powershell/bash
// names; MCP tools keep their own names and hit the engine's unknown-tool
// fail-closed path.
import type { HarnessGuardMap } from '../../guard/types.js';

export const claudeGuardMap: HarnessGuardMap = {
  toolAliases: {
    Write: 'write_file',
    Edit: 'edit_file',
    MultiEdit: 'edit_file',
    NotebookEdit: 'write_file',
  },
  shellTools: ['Bash', 'PowerShell', 'shell', 'powershell', 'bash'],
  shellKind: process.platform === 'win32' ? 'powershell' : 'posix',
};
