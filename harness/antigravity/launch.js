'use strict';

// `agy` opens an interactive main-agent session; adding `--print` (alias
// `-p`) plus a positional prompt runs one non-interactive turn and exits,
// which is what the council engine needs. A launch carrying only a model
// stays interactive with `--model <model>`. No `--agent` flag: Antigravity
// custom agents are subagent definitions, and a plugin agent that omits a
// `tools` list runs read-only. RightHand personas belong to the main agent,
// so the persona travels through RIGHTHAND_PERSONA, the state file, and the
// SessionStart hook injection instead (the Antigravity hook processes are
// spawned by the host and may not inherit launch-time environment).

const AGY_BIN = 'agy';

function buildLaunchArgs(personaName, resolution) {
  const model = resolution && resolution.model;
  const prompt = resolution && resolution.prompt;
  const hasModel = typeof model === 'string' && model.trim() !== '';
  const hasPrompt = typeof prompt === 'string' && prompt.trim() !== '';
  const args = [];
  if (hasModel) args.push('--model', model.trim());
  if (hasPrompt) args.push('-p', prompt.trim());
  return args;
}

function buildLaunch(personaName, resolution) {
  return {
    bin: AGY_BIN,
    args: buildLaunchArgs(personaName, resolution),
    env: { RIGHTHAND_PERSONA: personaName },
  };
}

module.exports = {
  AGY_BIN: AGY_BIN,
  buildLaunchArgs: buildLaunchArgs,
  buildLaunch: buildLaunch,
};
