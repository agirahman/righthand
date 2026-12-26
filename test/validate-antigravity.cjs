#!/usr/bin/env node
'use strict';

// Antigravity harness contract: manifest behaviour, launch argv, the shipped
// hook bundle, and the plugin surfaces Antigravity installs by copying.
// The functional hook runs execute the committed bundle the way Antigravity
// does: `node hooks/antigravity-hooks.mjs <event>` with the payload JSON on
// stdin and the hook process cwd set to the payload project.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const manifest = require(path.join(root, 'harness', 'antigravity', 'manifest.js'));
const launch = require(path.join(root, 'harness', 'antigravity', 'launch.js'));
const bundlePath = path.join(root, 'hooks', 'antigravity-hooks.mjs');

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
  return fs.mkdtempSync(path.join(os.tmpdir(), 'rh-agy-'));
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

check('manifest pins the Antigravity plugin install/enable shape', () => {
  assert.equal(manifest.key, 'antigravity');
  assert.deepEqual(manifest.aliases, ['agy', 'antigravity-cli']);
  assert.equal(manifest.dispatchable, true);
  assert.equal(manifest.bin, 'agy');
  assert.deepEqual(manifest.pathCheck, ['agy']);
  assert.equal(path.resolve(manifest.sourceDir()), root);
});

check('setupPlan installs the source directory, then enables the plugin', () => {
  const argvs = manifest.setupPlan().argvs;
  assert.deepEqual(argvs, [
    ['plugin', 'install', manifest.sourceDir()],
    ['plugin', 'enable', 'righthand'],
  ]);
});

check('updatePlan refreshes the live install, or skips with a setup hint when absent', () => {
  const plan = manifest.updatePlan({});
  if (plan.skip !== undefined) {
    assert.match(plan.skip, /not installed/i);
    return;
  }
  assert.deepEqual(plan.argvs, [
    ['plugin', 'install', manifest.sourceDir()],
    ['plugin', 'enable', 'righthand'],
  ]);
});

check('buildLaunch emits the one-shot agy argv with the persona env var', () => {
  assert.deepEqual(launch.buildLaunchArgs('thumb', {}), []);
  assert.deepEqual(launch.buildLaunch('thumb', { model: 'model-x', prompt: 'go' }), {
    bin: 'agy',
    args: ['--model', 'model-x', '-p', 'go'],
    env: { RIGHTHAND_PERSONA: 'thumb' },
  });
});

check('hook bundle ships, is committed, and stays self-contained', () => {
  const src = fs.readFileSync(bundlePath, 'utf8').replace(/\r\n/g, '\n');
  assert.ok(src.length > 20000, `bundle unexpectedly small (${src.length} chars)`);
  assert.ok(src.includes('righthandAntigravityHookRunner'), 'runner export missing from bundle');
  assert.ok(!/\bimport\s+['"]\.\//.test(src), 'relative import survived bundling');
});

check('unknown hook events fail open: silent, exit 0', () => {
  const dir = tmpProject();
  try {
    const r = runHook('nonsense-event', { cwd: dir }, dir);
    assert.equal(r.status, 0, `stderr: ${r.stderr}`);
    assert.equal(r.stdout.trim(), '', 'expected no output for an unwired event');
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
    assert.ok(out.injectSteps && out.injectSteps[0].systemMessage.systemMessage.length > 0, 'no persona prompt injected');
  } finally {
    rmDir(dir);
  }
});

check('pre-tool-use denies write_file under the readonly persona, allows read-only shell', () => {
  const dir = personaProject('middle');
  try {
    const deny = runHook('pre-tool-use', { cwd: dir, toolCall: { name: 'write_file', args: { Path: 'src/file.ts', Content: 'x' } } }, dir);
    assert.equal(deny.status, 0, `stderr: ${deny.stderr}`);
    const denied = JSON.parse(deny.stdout);
    assert.equal(denied.decision, 'deny');
    assert.ok(denied.reason.length > 0);

    const safe = runHook('pre-tool-use', { cwd: dir, toolCall: { name: 'run_command', args: { CommandLine: 'git status --short' } } }, dir);
    assert.equal(safe.status, 0, `stderr: ${safe.stderr}`);
    assert.equal(safe.stdout.trim(), '', `read-only shell must pass, got: ${safe.stdout.trim()}`);
  } finally {
    rmDir(dir);
  }
});

check('Antigravity does not auto-discover generated persona prompts as subagents', () => {
  const plugin = JSON.parse(fs.readFileSync(path.join(root, '.antigravity-plugin', 'plugin.json'), 'utf8'));
  assert.equal(plugin.agents, undefined, 'plugin manifest must not declare agents');
  assert.equal(fs.existsSync(path.join(root, 'agents')), false, 'root agents/ would be discovered as subagent definitions');
});

check('pre-tool-use allows the same write under the writer persona', () => {
  const dir = personaProject('thumb');
  try {
    const r = runHook('pre-tool-use', { cwd: dir, toolCall: { name: 'write_file', args: { Path: 'src/file.ts', Content: 'x' } } }, dir);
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
    assert.equal(out.decision, 'deny');
    assert.match(out.reason, /unusable/i);
  } finally {
    rmDir(dir);
  }
});

check('pre-tool-use allows unusable stdin when no readonly persona is active', () => {
  const dir = tmpProject();
  try {
    const r = runHook('pre-tool-use', undefined, dir);
    assert.equal(r.status, 0, `stderr: ${r.stderr}`);
    assert.equal(r.stdout.trim(), '');
  } finally {
    rmDir(dir);
  }
});

check('rules/righthand.md carries the Antigravity always_on trigger frontmatter', () => {
  const src = fs.readFileSync(path.join(root, 'rules', 'righthand.md'), 'utf8');
  assert.match(src, /^---\r?\ntrigger:\s*always_on\r?\n---/);
});

check('.antigravity-plugin/plugin.json matches package.json', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const plugin = JSON.parse(fs.readFileSync(path.join(root, '.antigravity-plugin', 'plugin.json'), 'utf8'));
  assert.equal(plugin.name, 'righthand');
  assert.equal(plugin.version, pkg.version);
  assert.equal(plugin.logo, 'assets/righthand-banner.png');
  assert.ok(fs.existsSync(path.join(root, plugin.logo)), 'referenced logo missing');
});

check('hooks.json wires both hooks to the committed bundle', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(root, 'hooks.json'), 'utf8'));
  const session = hooks['righthand-persona-session'];
  assert.ok(session && session.enabled === true, 'righthand-persona-session hook missing or disabled');
  assert.deepEqual(session.SessionStart, [{ type: 'command', command: 'node hooks/antigravity-hooks.mjs session-start', timeout: 30 }]);
  const guard = hooks['righthand-readonly-guard'];
  assert.ok(guard && guard.enabled === true, 'righthand-readonly-guard hook missing or disabled');
  assert.deepEqual(guard.PreToolUse, [{ matcher: '', hooks: [{ type: 'command', command: 'node hooks/antigravity-hooks.mjs pre-tool-use', timeout: 30 }] }]);
});

if (failed > 0) {
  console.error(`\nAntigravity validation FAILED with ${failed} errors.`);
  process.exit(1);
}

console.log('\nALL Antigravity checks passed.');
