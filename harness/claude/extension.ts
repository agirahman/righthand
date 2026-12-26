import { evaluateToolGuard } from '../../guard/engine.js';
import { loadAllPersonas, getPackageProfilesDir, readActivePersona, type PersonaMetadata } from '../common/index.js';
import { buildPersonaPrompt } from '../common/prompt.js';
import { claudeGuardMap } from './guard-map.js';
import { join } from 'node:path';
import type { GuardContext } from '../../guard/types.js';

// Claude Code runs plugin hooks as separate processes and delivers the event
// payload on stdin (hook_event_name, session_id, cwd, transcript_path, model,
// permission_mode; PreToolUse adds tool_name and tool_input). The hook
// process runs in the plugin root, not the user's launch directory, so every
// project-relative lookup must use the payload's cwd. A failing or missing
// hook must not be a backdoor around readonly, so the readonly branch below
// catches guard errors and denies explicitly instead of silently allowing.

export interface ClaudeHookPayload {
  hook_event_name?: string;
  session_id?: string;
  cwd?: string;
  transcript_path?: string;
  model?: string;
  permission_mode?: string;
  tool_name?: string;
  tool_input?: unknown;
}

function payloadCwd(payload: ClaudeHookPayload): string {
  return typeof payload.cwd === 'string' && payload.cwd.trim() !== '' ? payload.cwd : process.cwd();
}

// The env var works on hosts that forward it; Claude Code hook processes do
// not inherit launch-time env, so `righthand launch claude <persona>` writes
// the cwd state file and restores it on exit, and `righthand switch` writes
// it persistently.
function activePersonaName(cwd: string): string | null {
  const envPersona = process.env.RIGHTHAND_PERSONA?.trim();
  if (envPersona) return envPersona;
  return readActivePersona(cwd);
}

function loadClaudePersonas(cwd: string): Map<string, PersonaMetadata> {
  return loadAllPersonas(cwd, {
    packageDir: getPackageProfilesDir(),
    projectDirs: [join(cwd, 'profiles'), join(cwd, '.claude', 'profiles')],
  });
}

export async function runClaudeSessionStart(payload: ClaudeHookPayload): Promise<void> {
  const cwd = payloadCwd(payload);
  const active = activePersonaName(cwd);
  if (!active) return;
  const persona = loadClaudePersonas(cwd).get(active.toLowerCase());
  if (!persona) return;
  const response = {
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: buildPersonaPrompt(persona),
    },
  };
  process.stdout.write(`${JSON.stringify(response)}\n`);
}

export async function runClaudePreToolUse(payload: ClaudeHookPayload): Promise<void> {
  const cwd = payloadCwd(payload);
  const active = activePersonaName(cwd);
  if (!active) return;
  const persona = loadClaudePersonas(cwd).get(active.toLowerCase());
  if (!persona || persona.mode !== 'readonly') return;
  try {
    const input: Record<string, unknown> = payload.tool_input && typeof payload.tool_input === 'object'
      ? (payload.tool_input as Record<string, unknown>)
      : {};
    const ctx: GuardContext = {
      toolName: typeof payload.tool_name === 'string' && payload.tool_name.trim() !== '' ? payload.tool_name : 'unknown',
      input,
      cwd,
      scratchDirs: process.env.COMMANDCODE_SCRATCHPAD ? [process.env.COMMANDCODE_SCRATCHPAD] : [],
      persona: active,
      harness: claudeGuardMap,
    };
    const decision = evaluateToolGuard(persona.mode, ctx);
    if (decision.block) {
      const response = {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: decision.reason ?? 'Blocked by the readonly guard.',
        },
      };
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  } catch (error) {
    // Fail closed: a broken guard must not be a backdoor around readonly.
    const reason = error instanceof Error ? error.message : String(error);
    const response = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: `Blocked: the readonly guard failed to evaluate this call (${reason}).`,
      },
    };
    process.stdout.write(`${JSON.stringify(response)}\n`);
  }
}

function readStdinJson(): Promise<{ payload: ClaudeHookPayload; parsed: boolean }> {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk: string) => { data += chunk; });
    process.stdin.on('end', () => {
      if (data.trim() === '') { resolve({ payload: {}, parsed: true }); return; }
      try {
        resolve({ payload: JSON.parse(data) as ClaudeHookPayload, parsed: true });
      } catch {
        resolve({ payload: {}, parsed: false });
      }
    });
  });
}

export default async function righthandClaudeHookRunner(eventName?: string): Promise<void> {
  const event = eventName ?? process.argv[2];
  const { payload, parsed } = await readStdinJson();
  if (event === 'session-start') {
    await runClaudeSessionStart(payload);
    return;
  }
  if (event === 'pre-tool-use') {
    // Claude Code always feeds a PreToolUse event a JSON payload on stdin
    // carrying at least a `tool_name`. An unparseable, empty, or tool-less
    // payload means the event we just got is not the tool call we think it
    // is; a readonly guard must fail closed.
    const usable = parsed
      && payload !== null
      && typeof payload === 'object'
      && (typeof payload.tool_name === 'string' || payload.tool_input !== undefined);
    if (!usable) {
      const response = {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: 'hook stdin was unusable, so the readonly guard refused rather than allowed',
        },
      };
      process.stdout.write(`${JSON.stringify(response)}\n`);
      return;
    }
    await runClaudePreToolUse(payload);
    return;
  }
  process.stderr.write(`righthand-hooks: unknown hook event '${event}' (expected 'session-start' or 'pre-tool-use')\n`);
  process.exitCode = 2;
}

// Script entry: `node hooks/claude-hooks.mjs <session-start|pre-tool-use>`
if (typeof process !== 'undefined' && process.argv[1]) {
  void righthandClaudeHookRunner();
}
