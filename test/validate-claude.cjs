#!/usr/bin/env node
'use strict';

// Claude Code harness contract: manifest behaviour, launch argv, the shipped
// hook bundle, and the plugin surfaces Claude Code installs from the
// marketplace. The functional hook runs execute the committed bundle the way
// Claude Code does: `node hooks/claude-hooks.mjs <event>` with the payload
// JSON on stdin and the hook process cwd set to the payload project.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const manifest = require(path.join(root, 'harness', 'claude', 'manifest.js'));
const launch = require(path.join(root, 'harness', 'claude', 'launch.js'));
const bundlePath = path.join(root, 'hooks', 'claude-hooks.mjs');

let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`OK: ${name}`);
  } catch (e) {
    console.error(`FAIL: ${name} -> ${e.message}`);
    failed++;
  }
}

function tmpProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'rh-cc-'));
}

function rmDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // best effort
  }
}

function personaProject(persona) {
  const dir = tmpProject();
  fs.cpSync(path.join(root, 'profiles'), path.join(dir, 'profiles'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.righthand', 'state'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.righthand', 'state', 'active-persona.json'), JSON.stringify({ active: persona }));
  return dir;
}

function runHook(event, payload, dir) {
  const env = { ...process.env };
  delete env.RIGHTHAND_PERSONA;
  const input = payload === undefined ? '' : JSON.stringify(payload);
  const r = spawnSync(process.execPath, [bundlePath, event], {
    input,
    cwd: dir,
    encoding: 'utf8',
    timeout: 30000,
    env,
  });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

check('manifest pins the Claude Code marketplace + plugin install shape', () => {
  assert.equal(manifest.key, 'claude');
  assert.deepEqual(manifest.aliases, ['cc', 'claude-code']);
  assert.equal(manifest.dispatchable, true);
  assert.equal(manifest.bin, 'claude');
  assert.deepEqual(manifest.pathCheck, ['claude']);
  assert.equal(manifest.skillsBundled, true, 'Claude Code discovers skills from the installed plugin');
  assert.equal(manifest.launchWritesState, true, 'claude hooks do not inherit launch env; the state file carries the persona');
  assert.equal(path.resolve(manifest.marketplaceSource()), root);
});

check('setupPlan registers the local marketplace, then installs the plugin', () => {
  assert.deepEqual(manifest.setupPlan().argvs, [
    ['plugin', 'marketplace', 'add', manifest.marketplaceSource()],
    ['plugin', 'install', 'righthand@righthand'],
  ]);
});

check('updatePlan skips with a setup hint when the plugin is not installed', () => {
  const plan = manifest.updatePlan({ cache: { claudePlugin: { configured: false, version: null, settingsPath: null, error: null } } });
  assert.equal(plan.skip, 'plugin not installed. Run: righthand setup claude');
});

check('updatePlan re-registers the local marketplace and reinstalls the plugin', () => {
  const plan = manifest.updatePlan({ cache: { claudePlugin: { configured: true, version: null, settingsPath: null, error: null } } });
  assert.deepEqual(plan.argvs, [
    ['plugin', 'marketplace', 'remove', 'righthand'],
    ['plugin', 'marketplace', 'add', manifest.marketplaceSource()],
    ['plugin', 'install', 'righthand@righthand'],
  ]);
});

check('updatePlan skips when the plugin config is unreadable', () => {
  const plan = manifest.updatePlan({ cache: { claudePlugin: { configured: false, version: null, settingsPath: 'C:\\claude\\settings.json', error: 'ENOENT' } } });
  assert.match(plan.skip, /config unreadable/);
});

check('buildLaunch emits the bare claude argv with the persona env var', () => {
  assert.deepEqual(launch.buildLaunchArgs('thumb', {}), []);
  assert.deepEqual(launch.buildLaunch('thumb', { model: 'model-x', prompt: 'go' }), {
    bin: 'claude',
    args: ['--model', 'model-x', '-p', 'go'],
    env: { RIGHTHAND_PERSONA: 'thumb' },
  });
});

check('hook bundle ships, is committed, and stays self-contained', () => {
  const src = fs.readFileSync(bundlePath, 'utf8').replace(/\r\n/g, '\n');
  assert.ok(src.length > 20000, `bundle unexpectedly small (${src.length} chars)`);
  assert.ok(src.includes('righthandClaudeHookRunner'), 'runner export missing from bundle');
  assert.ok(!/\bimport\s+['"]\.\//.test(src), 'relative import survived bundling');
});

check('unknown hook events report on stderr and exit non-zero', () => {
  const dir = tmpProject();
  try {
    const r = runHook('nonsense-event', { cwd: dir }, dir);
    assert.equal(r.status, 2, `stderr: ${r.stderr}`);
    assert.equal(r.stdout.trim(), '', 'expected no stdout for an unwired event');
    assert.match(r.stderr, /unknown hook event/);
  } finally {
    rmDir(dir);
  }
});

check('session-start stays silent when no persona is active', () => {
  const dir = tmpProject();
  try {
    const r = runHook('session-start', { cwd: dir }, dir);
    assert.equal(r.status, 0, `stderr: ${r.stderr}`);
    assert.equal(r.stdout.trim(), '');
  } finally {
    rmDir(dir);
  }
});

check('session-start injects the active readonly persona prompt', () => {
  const dir = personaProject('middle');
  try {
    const r = runHook('session-start', { cwd: dir }, dir);
    assert.equal(r.status, 0, `stderr: ${r.stderr}`);
    const out = JSON.parse(r.stdout);
    assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
    assert.ok(out.hookSpecificOutput.additionalContext.length > 0, 'no persona prompt injected');
  } finally {
    rmDir(dir);
  }
});

check('pre-tool-use denies a write under the readonly persona, allows a read-only shell', () => {
  const dir = personaProject('middle');
  try {
    const deny = runHook('pre-tool-use', { cwd: dir, tool_name: 'Write', tool_input: { file_path: 'src/file.ts', content: 'x' } }, dir);
    assert.equal(deny.status, 0, `stderr: ${deny.stderr}`);
    const denied = JSON.parse(deny.stdout);
    assert.equal(denied.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny');
    assert.ok(denied.hookSpecificOutput.permissionDecisionReason.length > 0);

    const safe = runHook('pre-tool-use', { cwd: dir, tool_name: 'Bash', tool_input: { command: 'git status --short' } }, dir);
    assert.equal(safe.status, 0, `stderr: ${safe.stderr}`);
    assert.equal(safe.stdout.trim(), '', `read-only shell must pass, got: ${safe.stdout.trim()}`);
  } finally {
    rmDir(dir);
  }
});

check('Claude Code does not auto-discover generated persona prompts as subagents', () => {
  const plugin = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(plugin.agents, undefined, 'plugin manifest must not declare agents');
  assert.equal(fs.existsSync(path.join(root, 'agents')), false, 'root agents/ would be discovered as subagent definitions');
});

check('pre-tool-use allows Claude read tools under the readonly persona', () => {
  const dir = personaProject('middle');
  try {
    const calls = [
      { tool_name: 'Read', tool_input: { file_path: 'src/file.ts' } },
      { tool_name: 'Grep', tool_input: { pattern: 'file', path: 'src' } },
      { tool_name: 'Glob', tool_input: { pattern: '**/*.ts' } },
    ];
    for (const payload of calls) {
      const r = runHook('pre-tool-use', { cwd: dir, ...payload }, dir);
      assert.equal(r.status, 0, `stderr: ${r.stderr}`);
      assert.equal(r.stdout.trim(), '', `${payload.tool_name} must pass under readonly, got: ${r.stdout.trim()}`);
    }
  } finally {
    rmDir(dir);
  }
});

check('pre-tool-use allows the same write under the writer persona', () => {
  const dir = personaProject('thumb');
  try {
    const r = runHook('pre-tool-use', { cwd: dir, tool_name: 'Write', tool_input: { file_path: 'src/file.ts', content: 'x' } }, dir);
    assert.equal(r.status, 0, `stderr: ${r.stderr}`);
    assert.equal(r.stdout.trim(), '', `writer persona must pass, got: ${r.stdout.trim()}`);
  } finally {
    rmDir(dir);
  }
});

check('pre-tool-use fails closed on unusable stdin when readonly is active', () => {
  const dir = personaProject('middle');
  try {
    const r = runHook('pre-tool-use', undefined, dir);
    assert.equal(r.status, 0, `stderr: ${r.stderr}`);
    const out = JSON.parse(r.stdout);
    assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /unusable/i);
  } finally {
    rmDir(dir);
  }
});

check('pre-tool-use refuses an unusable stdin payload even without a persona', () => {
  // Claude Code always feeds PreToolUse a JSON payload; a payload that is
  // not the tool call we think it is must never be a backdoor around the
  // guard, so the refuse precedes the persona lookup.
  const dir = tmpProject();
  try {
    const r = runHook('pre-tool-use', undefined, dir);
    assert.equal(r.status, 0, `stderr: ${r.stderr}`);
    const out = JSON.parse(r.stdout);
    assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /unusable/i);
  } finally {
    rmDir(dir);
  }
});

check('.claude-plugin/plugin.json matches package.json and wires both hooks', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const plugin = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(plugin.name, 'righthand');
  assert.equal(plugin.version, pkg.version);
  // settings.json shape: event -> matcher groups -> inner "hooks" handler
  // array; each handler is a full command hook (type + command + args),
  // not a bare {command, args} object.
  assert.deepEqual(plugin.hooks.SessionStart, [
    { hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/hooks/claude-hooks.mjs', 'session-start'] }] },
  ]);
  assert.deepEqual(plugin.hooks.PreToolUse, [
    { hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/hooks/claude-hooks.mjs', 'pre-tool-use'] }] },
  ]);
});

check('.claude-plugin/marketplace.json pins the plugin to the package version', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const marketplace = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'marketplace.json'), 'utf8'));
  assert.equal(marketplace.name, 'righthand');
  const entry = marketplace.plugins.find((p) => p.name === 'righthand');
  assert.ok(entry, 'righthand marketplace entry missing');
  assert.equal(entry.source, '.');
  assert.equal(entry.version, pkg.version);
});

if (failed > 0) {
  console.error(`\nClaude Code validation FAILED with ${failed} errors.`);
  process.exit(1);
}

console.log('\nALL Claude Code checks passed.');
