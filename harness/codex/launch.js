'use strict';

// `codex exec [OPTIONS] [PROMPT]` runs a one-shot non-interactive session; a
// bare `codex [OPTIONS] [PROMPT]` opens the interactive TUI. A launch with
// only a model stays in the TUI with `codex -m <model>`; a launch carrying a
// prompt switches to `codex exec [prompt]` (optionally with `-m <model>`),
// matching how the council engine pipes prompts through stdin. The persona
// travels through RIGHTHAND_PERSONA, which the plugin hook reads on
// SessionStart, and the active state it writes for the readonly guard.

const CODEX_BIN = 'codex';

function buildLaunchArgs(personaName, resolution) {
  const model = resolution && resolution.model;
  const prompt = resolution && resolution.prompt;
  const hasModel = typeof model === 'string' && model.trim() !== '';
  const hasPrompt = typeof prompt === 'string' && prompt.trim() !== '';
  if (!hasModel && !hasPrompt) return [];
  if (hasPrompt) {
    const args = ['exec'];
    if (hasModel) args.push('-m', model.trim());
    args.push(prompt.trim());
    return args;
  }
  return ['-m', model.trim()];
}

function buildLaunch(personaName, resolution) {
  return {
    bin: CODEX_BIN,
    args: buildLaunchArgs(personaName, resolution),
    env: { RIGHTHAND_PERSONA: personaName },
  };
}

module.exports = {
  CODEX_BIN: CODEX_BIN,
  buildLaunchArgs: buildLaunchArgs,
  buildLaunch: buildLaunch,
};
