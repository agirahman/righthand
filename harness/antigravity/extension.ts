import { evaluateToolGuard } from '../../guard/engine.js';
import { loadAllPersonas, getPackageProfilesDir, readActivePersona, type PersonaMetadata } from '../common/index.js';
import { buildPersonaPrompt } from '../common/prompt.js';
import { antigravityGuardMap } from './guard-map.js';
import { join } from 'node:path';
import type { GuardContext } from '../../guard/types.js';

// Antigravity runs plugin hooks as separate processes (cmd.exe on Windows) and
// delivers the event payload on stdin (conversationId, cwd, workspacePaths,
// hookEventName; PreToolUse adds toolCall {id, name, args}). Hook processes
// run in the plugin's install directory, not the user's launch directory, so
// every project-relative lookup must use the payload's cwd.
//
// Antigravity fails open on unrecognized hook output, and its native PreToolUse
// contract is `{"decision": "deny", "reason": "..."}` on a zero exit, so the
// readonly branch below never exits nonzero: every internal error prints an
// explicit deny instead of being silently swallowed by the host.

export interface AntigravityHookPayload {
  conversationId?: string;
  workspacePaths?: string[];
  transcriptPath?: string;
  artifactDirectoryPath?: string;
  modelName?: string;
  lastUserInput?: string;
  hookEventName?: string;
  cwd?: string;
  rootConversationId?: string;
  toolCall?: {
    id?: string;
    name?: string;
    args?: unknown;
  };
}

function payloadCwd(payload: AntigravityHookPayload): string {
  return typeof payload.cwd === 'string' && payload.cwd.trim() !== '' ? payload.cwd : process.cwd();
}

// The env var works when the launch forwards it; `righthand launch antigravity
// <persona>` hands the persona off through the state file the hooks read and
// restores it on exit, and `righthand switch` writes it persistently.
function activePersonaName(cwd: string): string | null {
  const envPersona = process.env.RIGHTHAND_PERSONA?.trim();
  if (envPersona) return envPersona;
  return readActivePersona(cwd);
}

function loadAntigravityPersonas(cwd: string): Map<string, PersonaMetadata> {
  return loadAllPersonas(cwd, {
    packageDir: getPackageProfilesDir(),
    projectDirs: [join(cwd, 'profiles'), join(cwd, '.agents', 'profiles')],
  });
}

// Map Antigravity's native tool arguments onto the engine's input shape so the
// shared guard evaluates exactly what the tool would do. `write_file` carries
// {Path, Content}, `edit_file` carries {Path, Target, Replacement}, and
// `run_command` carries {CommandLine}. Anything else passes through: the
// engine's unknown-tool rule then fails closed only when a mutating field is
// present, which is the same behaviour Codex gives MCP tools.
function antigravityToolInput(name: string, args: unknown): Record<string, unknown> {
  const a = (args && typeof args === 'object') ? (args as Record<string, unknown>) : {};
  switch (name) {
    case 'write_file':
      return { file_path: a.Path ?? a.path, content: a.Content ?? a.content };
    case 'edit_file':
      return { file_path: a.Path ?? a.path, old_string: a.Target, new_string: a.Replacement ?? a.content };
    case 'run_command':
      return { command: a.CommandLine ?? a.command };
    default:
      return { ...a };
  }
}

export async function runAntigravitySessionStart(payload: AntigravityHookPayload): Promise<void> {
  const cwd = payloadCwd(payload);
  const active = activePersonaName(cwd);
  if (!active) return;
  const persona = loadAntigravityPersonas(cwd).get(active.toLowerCase());
  if (!persona) return;
  const response = {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: buildPersonaPrompt(persona),
        },
      },
    ],
  };
  process.stdout.write(`${JSON.stringify(response)}\n`);
}

export async function runAntigravityPreToolUse(payload: AntigravityHookPayload): Promise<void> {
  const cwd = payloadCwd(payload);
  const active = activePersonaName(cwd);
  if (!active) return;
  const persona = loadAntigravityPersonas(cwd).get(active.toLowerCase());
  if (!persona || persona.mode !== 'readonly') return;
  try {
    const toolName = typeof payload.toolCall?.name === 'string' && payload.toolCall.name.trim() !== ''
      ? payload.toolCall.name
      : 'unknown';
    const input = antigravityToolInput(toolName, payload.toolCall?.args);
    const ctx: GuardContext = {
      toolName,
      input,
      cwd,
      scratchDirs: process.env.COMMANDCODE_SCRATCHPAD ? [process.env.COMMANDCODE_SCRATCHPAD] : [],
      persona: active,
      harness: antigravityGuardMap,
    };
    const decision = evaluateToolGuard(persona.mode, ctx);
    if (decision.block) {
      const response = {
        decision: 'deny',
        reason: decision.reason ?? 'Blocked by the readonly guard.',
      };
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  } catch (error) {
    // Fail closed: a broken guard must not be a backdoor around readonly.
    const reason = error instanceof Error ? error.message : String(error);
    const response = {
      decision: 'deny',
      reason: `Blocked: the readonly guard failed to evaluate this call (${reason}).`,
    };
    process.stdout.write(`${JSON.stringify(response)}\n`);
  }
}

function readStdinJson(): Promise<{ payload: AntigravityHookPayload; parsed: boolean }> {
  return new Promise((resolvePromise) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk: string) => { data += chunk; });
    process.stdin.on('end', () => {
      if (data.trim() === '') { resolvePromise({ payload: {}, parsed: true }); return; }
      try {
        resolvePromise({ payload: JSON.parse(data) as AntigravityHookPayload, parsed: true });
      } catch {
        resolvePromise({ payload: {}, parsed: false });
      }
    });
  });
}

export default async function righthandAntigravityHookRunner(eventName?: string): Promise<void> {
  const event = eventName ?? process.argv[2];
  const { payload, parsed } = await readStdinJson();
  if (event === 'session-start') {
    await runAntigravitySessionStart(payload);
    return;
  }
  if (event === 'pre-tool-use') {
    // Antigravity always feeds a PreToolUse event a JSON payload on stdin
    // carrying at least a `toolCall`. An unparseable, empty, or tool-less
    // payload means the event we just got is not the tool call we think it
    // is; a readonly guard must fail closed.
    const usable = parsed
      && payload !== null
      && typeof payload === 'object'
      && (payload.toolCall !== undefined || (typeof payload.cwd === 'string' && payload.cwd.trim() !== ''));
    if (!usable) {
      const active = activePersonaName(process.cwd());
      const personas = active ? loadAntigravityPersonas(process.cwd()) : null;
      const readonlyActive = active !== null && personas?.get(active.toLowerCase())?.mode === 'readonly';
      if (readonlyActive) {
        const response = {
          decision: 'deny',
          reason: 'pre-tool-use stdin was unusable, so the readonly guard refused rather than allowed',
        };
        process.stdout.write(`${JSON.stringify(response)}\n`);
      }
      return;
    }
    await runAntigravityPreToolUse(payload);
    return;
  }
  // Antigravity fails open on unrecognized output, so an event this plugin
  // does not wire stays silent instead of printing noise to the host.
}

// Script entry: `node hooks/antigravity-hooks.mjs <session-start|pre-tool-use>`
if (typeof process !== 'undefined' && process.argv[1]) {
  void righthandAntigravityHookRunner();
}
