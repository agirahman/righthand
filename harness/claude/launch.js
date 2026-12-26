'use strict';

// Launch contract for the Claude Code harness.
//
// Claude Code has no persona or subagent flag: a RightHand persona belongs to
// the main agent, never a spawned subagent, so `claude` starts with only an
// optional model override and an optional headless prompt. Claude Code hook
// processes do not inherit launch-time environment, so the active persona
// travels through the per-directory state file that `righthand launch
// claude <persona>` writes and restores on exit (manifest's
// launchWritesState), and the SessionStart hook reads it back.

const CLAUDE_BIN = 'claude';

function buildLaunchArgs(personaName, resolution) {
  const args = [];
  const model = String((resolution && resolution.model) || '').trim();
  const prompt = String((resolution && resolution.prompt) || '').trim();
  if (model) args.push('--model', model);
  if (prompt) args.push('-p', prompt);
  return args;
}

function buildLaunch(personaName, resolution) {
  return {
    bin: CLAUDE_BIN,
    args: buildLaunchArgs(personaName, resolution),
    env: { RIGHTHAND_PERSONA: personaName },
  };
}

module.exports = { CLAUDE_BIN, buildLaunch, buildLaunchArgs };
