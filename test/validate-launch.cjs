const path = require('node:path');

const root = path.join(__dirname, '..');
const launch = require(path.join(root, 'bin', 'launch.js'));

let failed = 0;
let passed = 0;

function check(label, fn) {
  try {
    fn();
    console.log(`OK: ${label}`);
    passed++;
  } catch (e) {
    console.error(`FAIL: ${label} -> ${e && e.message ? e.message : e}`);
    failed++;
  }
}

check('model present: -m with exact model in right order', () => {
  const args = launch.buildLaunchArgs('thumb', { model: 'reflection/beam:free' });
  const expected = ['-t', '--yolo', '-m', 'reflection/beam:free', '--mod-option', 'default=thumb'];
  if (JSON.stringify(args) !== JSON.stringify(expected)) throw new Error(JSON.stringify(args));
});

check('model absent: no -m at all', () => {
  const args = launch.buildLaunchArgs('index', { model: '' });
  if (args.includes('-m')) throw new Error('unexpected -m');
  const expected = ['-t', '--yolo', '--mod-option', 'default=index'];
  if (JSON.stringify(args) !== JSON.stringify(expected)) throw new Error(JSON.stringify(args));
});

check('model absent (null resolution): no -m', () => {
  const args = launch.buildLaunchArgs('index', null);
  if (JSON.stringify(args) !== JSON.stringify(['-t', '--yolo', '--mod-option', 'default=index'])) throw new Error(JSON.stringify(args));
});

check('persona with spaces stays single --mod-option arg', () => {
  const args = launch.buildLaunchArgs('my persona', { model: 'm' });
  const idx = args.indexOf('--mod-option');
  if (idx === -1) throw new Error('no --mod-option');
  if (args[idx + 1] !== 'default=my persona') throw new Error('bad mod-option value');
  // ensure it is a single array element
  if (args.filter((a) => a.startsWith('default=')).length !== 1) throw new Error('split');
});

check('formatCommand quotes args with spaces', () => {
  const line = launch.formatCommand('cmdc', ['a', 'b c', 'd']);
  if (line !== 'cmdc a "b c" d') throw new Error(line);
});

check('formatCommand leaves plain args unquoted', () => {
  const line = launch.formatCommand('cmdc', ['-t', '--yolo']);
  if (line !== 'cmdc -t --yolo') throw new Error(line);
});

// ---------------------------------------------------------------------------
// CLI level: cross-harness launch must never forward another harness's model
// ---------------------------------------------------------------------------
const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const PERSONA = 'thumb';
const CMDC_MODEL = '9router-bili/cmc/deepseek/deepseek-v4.1-flash';
const PI_MODEL = '9router/agness/agnes-2.5-flash';
const OMP_MODEL = 'omp-probe-model';
const OC_MODEL = 'probe-prov/oc-probe-model';
const CODEX_MODEL = 'codex-probe-model';

check('CLI-level checks derive the bin from launch.CMDC_BIN', () => {
  if (launch.CMDC_BIN !== 'cmdc' && launch.CMDC_BIN !== 'cmd') {
    throw new Error(`unexpected platform bin: ${launch.CMDC_BIN}`);
  }
  if (process.platform !== 'win32' && launch.CMDC_BIN !== 'cmd') {
    throw new Error(`POSIX bin must be "cmd", got "${launch.CMDC_BIN}"`);
  }
  const source = fs.readFileSync(__filename, 'utf8');
  const cliStart = source.indexOf('// CLI level:');
  if (cliStart === -1) throw new Error('CLI-level section marker missing');
  const hardcoded = source.slice(cliStart).match(/(['"`])cmd[cd]? -t --yolo/g);
  if (hardcoded) throw new Error(`hardcoded harness bin in CLI-level checks: ${hardcoded.join(', ')}`);
});

function mkProject(personas) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-launch-'));
  if (personas) {
    const cfg = path.join(dir, '.righthand');
    fs.mkdirSync(cfg, { recursive: true });
    fs.writeFileSync(path.join(cfg, 'persona.json'), JSON.stringify({ personas }));
  }
  return dir;
}

function launchPrint(dir, args) {
  const env = Object.assign({}, process.env);
  // The palm model must not leak in: these checks are about the config.
  delete env.HERDR_PANE_ID;
  delete env.RIGHTHAND_PERSONA;
  const r = spawnSync(process.execPath, [path.join(root, 'bin', 'righthand.js'), 'launch', ...args, '--print'], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 60000,
    env,
  });
  if (r.status !== 0) throw new Error(`exit ${r.status}: ${(r.stderr || '').trim()}`);
  return (r.stdout || '').replace(/\r\n/g, '\n').trim();
}

check('launch thumb --print is byte-identical to the pre-change baseline', () => {
  const dir = mkProject(null);
  try {
    const out = launchPrint(dir, [PERSONA]);
    if (out !== `${launch.CMDC_BIN} -t --yolo --mod-option default=thumb`) throw new Error(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('launch pi thumb --print never forwards the commandcode model', () => {
  const dir = mkProject({ [PERSONA]: { harness: 'commandcode', model: CMDC_MODEL } });
  try {
    const out = launchPrint(dir, ['pi', PERSONA]);
    if (out.includes(CMDC_MODEL)) throw new Error(`forwarded cmdc model: ${out}`);
    if (out.includes('--model')) throw new Error(`unexpected --model: ${out}`);
    if (out !== `pi --approve\nenv: RIGHTHAND_PERSONA=${PERSONA}`) throw new Error(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('launch pi thumb --print emits exactly the pi models entry', () => {
  const dir = mkProject({ [PERSONA]: { harness: 'commandcode', model: CMDC_MODEL, models: { pi: PI_MODEL } } });
  try {
    const out = launchPrint(dir, ['pi', PERSONA]);
    if (out.includes(CMDC_MODEL)) throw new Error(`forwarded cmdc model: ${out}`);
    const models = out.split('\n').filter((line) => line.includes('--model '));
    if (models.length !== 1) throw new Error(`expected one --model: ${out}`);
    if (out !== `pi --approve --model ${PI_MODEL}\nenv: RIGHTHAND_PERSONA=${PERSONA}`) throw new Error(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('launch thumb --print keeps the commandcode model when models is present', () => {
  const dir = mkProject({ [PERSONA]: { harness: 'commandcode', model: CMDC_MODEL, models: { pi: PI_MODEL } } });
  try {
    const out = launchPrint(dir, [PERSONA]);
    if (out !== `${launch.CMDC_BIN} -t --yolo -m ${CMDC_MODEL} --mod-option default=thumb`) throw new Error(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('launch omp thumb --print loads the repo extension with an absolute -e path', () => {
  const dir = mkProject({ [PERSONA]: { harness: 'commandcode', model: CMDC_MODEL } });
  try {
    const out = launchPrint(dir, ['omp', PERSONA]);
    if (out.includes(CMDC_MODEL)) throw new Error(`forwarded cmdc model: ${out}`);
    const lines = out.split('\n');
    // The path is quoted only when it contains a space, so Windows and POSIX agree.
    const m = /^omp -e (".*"|\S+)$/.exec(lines[0]);
    if (!m) throw new Error(out);
    // quoteArg escapes backslashes for display, so undo that before resolving.
    const extPath = m[1].replace(/^"|"$/g, '').replace(/\\\\/g, '\\');
    if (!path.isAbsolute(extPath)) throw new Error('extension path is not absolute: ' + extPath);
    if (!extPath.endsWith(path.join('.omp', 'extensions', 'righthand.ts'))) throw new Error('wrong extension: ' + extPath);
    if (lines[1] !== `env: RIGHTHAND_PERSONA=${PERSONA}`) throw new Error(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('launch omp thumb --print emits exactly the omp models entry', () => {
  const dir = mkProject({ [PERSONA]: { harness: 'commandcode', model: CMDC_MODEL, models: { omp: OMP_MODEL } } });
  try {
    const out = launchPrint(dir, ['omp', PERSONA]);
    const first = out.split('\n')[0];
    if (!first.endsWith(` --model=${OMP_MODEL}`)) throw new Error(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('launch opencode thumb --print forwards the opencode model through run', () => {
  const dir = mkProject({ [PERSONA]: { harness: 'commandcode', model: CMDC_MODEL, models: { opencode: OC_MODEL } } });
  try {
    const out = launchPrint(dir, ['opencode', PERSONA]);
    if (out.includes(CMDC_MODEL)) throw new Error(`forwarded cmdc model: ${out}`);
    if (out !== `opencode run -m ${OC_MODEL} --auto\nenv: RIGHTHAND_PERSONA=${PERSONA}`) throw new Error(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('launch opencode thumb --print stays the bare TUI without a model', () => {
  const dir = mkProject({ [PERSONA]: { harness: 'commandcode', model: CMDC_MODEL } });
  try {
    const out = launchPrint(dir, ['opencode', PERSONA]);
    if (out.includes('run')) throw new Error(`unexpected run subcommand: ${out}`);
    if (out !== `opencode\nenv: RIGHTHAND_PERSONA=${PERSONA}`) throw new Error(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('launch codex thumb --print forwards the codex model through -m', () => {
  const dir = mkProject({ [PERSONA]: { harness: 'commandcode', model: CMDC_MODEL, models: { codex: CODEX_MODEL } } });
  try {
    const out = launchPrint(dir, ['codex', PERSONA]);
    if (out.includes(CMDC_MODEL)) throw new Error(`forwarded cmdc model: ${out}`);
    if (out !== `codex -m ${CODEX_MODEL}\nenv: RIGHTHAND_PERSONA=${PERSONA}`) throw new Error(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('launch codex thumb --print stays the bare TUI without a model', () => {
  const dir = mkProject({ [PERSONA]: { harness: 'commandcode', model: CMDC_MODEL } });
  try {
    const out = launchPrint(dir, ['codex', PERSONA]);
    if (out !== `codex\nenv: RIGHTHAND_PERSONA=${PERSONA}`) throw new Error(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const AGY_MODEL = 'agy-probe-model';

check('launch antigravity thumb --print forwards the antigravity model through --model', () => {
  const dir = mkProject({ [PERSONA]: { harness: 'commandcode', model: CMDC_MODEL, models: { antigravity: AGY_MODEL } } });
  try {
    const out = launchPrint(dir, ['antigravity', PERSONA]);
    if (out.includes(CMDC_MODEL)) throw new Error(`forwarded cmdc model: ${out}`);
    if (out !== `agy --model ${AGY_MODEL}\nenv: RIGHTHAND_PERSONA=${PERSONA}`) throw new Error(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

check('launch antigravity thumb --print stays the bare TUI without a model', () => {
  const dir = mkProject({ [PERSONA]: { harness: 'commandcode', model: CMDC_MODEL } });
  try {
    const out = launchPrint(dir, ['antigravity', PERSONA]);
    if (out !== `agy\nenv: RIGHTHAND_PERSONA=${PERSONA}`) throw new Error(out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

function launchRun(dir, args, extraEnv) {
  const env = Object.assign({}, process.env, extraEnv || {});
  delete env.RIGHTHAND_PERSONA;
  return spawnSync(process.execPath, [path.join(root, 'bin', 'righthand.js'), 'launch', ...args], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 60000,
    env,
  });
}

function writeFakeBin(binDir, binary, stateOut) {
  const script = path.join(binDir, `fake-${binary}.js`);
  fs.writeFileSync(script, [
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const state = path.join(process.cwd(), '.righthand', 'state', 'active-persona.json');",
    "const active = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, 'utf8')).active : null;",
    "fs.writeFileSync(process.env.RH_LAUNCH_STATE_OUT, String(active));",
    'process.exit(0);',
  ].join('\n'), 'utf8');
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(binDir, `${binary}.cmd`), `@node "${script}" %*\r\n`, 'utf8');
  } else {
    const shim = path.join(binDir, binary);
    fs.writeFileSync(shim, `#!/bin/sh\nexec node "${script}" "$@"\n`, 'utf8');
    fs.chmodSync(shim, 0o755);
  }
}

check('launch codex handoff writes active state for the child and leaves no state behind', () => {
  const dir = mkProject(null);
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-fake-codex-'));
  const out = path.join(binDir, 'seen.txt');
  writeFakeBin(binDir, 'codex', out);
  try {
    const r = launchRun(dir, ['codex', PERSONA], {
      PATH: binDir + path.delimiter + (process.env.PATH || ''),
      RH_LAUNCH_STATE_OUT: out,
    });
    if (r.status !== 0) throw new Error(`exit ${r.status}: ${r.stderr || ''}`);
    if (fs.readFileSync(out, 'utf8').trim() !== PERSONA) throw new Error('child did not see launch persona');
    if (fs.existsSync(path.join(dir, '.righthand'))) throw new Error('launch left .righthand state behind');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(binDir, { recursive: true, force: true });
  }
});

check('launch codex handoff restores the previous active state on exit', () => {
  const dir = mkProject(null);
  const statePath = path.join(dir, '.righthand', 'state', 'active-persona.json');
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const prior = JSON.stringify({ active: 'index', updatedAt: '2026-01-01T00:00:00.000Z' }) + '\n';
  fs.writeFileSync(statePath, prior, 'utf8');
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-fake-codex-'));
  const out = path.join(binDir, 'seen.txt');
  writeFakeBin(binDir, 'codex', out);
  try {
    const r = launchRun(dir, ['codex', PERSONA], {
      PATH: binDir + path.delimiter + (process.env.PATH || ''),
      RH_LAUNCH_STATE_OUT: out,
    });
    if (r.status !== 0) throw new Error(`exit ${r.status}: ${r.stderr || ''}`);
    if (fs.readFileSync(out, 'utf8').trim() !== PERSONA) throw new Error('child did not see launch persona');
    if (fs.readFileSync(statePath, 'utf8') !== prior) throw new Error('previous state was not restored');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(binDir, { recursive: true, force: true });
  }
});

check('launch antigravity handoff writes active state for the child and leaves no state behind', () => {
  const dir = mkProject(null);
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-fake-agy-'));
  const out = path.join(binDir, 'seen.txt');
  writeFakeBin(binDir, 'agy', out);
  try {
    const r = launchRun(dir, ['antigravity', PERSONA], {
      PATH: binDir + path.delimiter + (process.env.PATH || ''),
      RH_LAUNCH_STATE_OUT: out,
    });
    if (r.status !== 0) throw new Error(`exit ${r.status}: ${r.stderr || ''}`);
    if (fs.readFileSync(out, 'utf8').trim() !== PERSONA) throw new Error('child did not see launch persona');
    if (fs.existsSync(path.join(dir, '.righthand'))) throw new Error('launch left .righthand state behind');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(binDir, { recursive: true, force: true });
  }
});

check('launch antigravity handoff restores the previous active state on exit', () => {
  const dir = mkProject(null);
  const statePath = path.join(dir, '.righthand', 'state', 'active-persona.json');
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const prior = JSON.stringify({ active: 'index', updatedAt: '2026-01-01T00:00:00.000Z' }) + '\n';
  fs.writeFileSync(statePath, prior, 'utf8');
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-fake-agy-'));
  const out = path.join(binDir, 'seen.txt');
  writeFakeBin(binDir, 'agy', out);
  try {
    const r = launchRun(dir, ['antigravity', PERSONA], {
      PATH: binDir + path.delimiter + (process.env.PATH || ''),
      RH_LAUNCH_STATE_OUT: out,
    });
    if (r.status !== 0) throw new Error(`exit ${r.status}: ${r.stderr || ''}`);
    if (fs.readFileSync(out, 'utf8').trim() !== PERSONA) throw new Error('child did not see launch persona');
    if (fs.readFileSync(statePath, 'utf8') !== prior) throw new Error('previous state was not restored');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(binDir, { recursive: true, force: true });
  }
});

check('Codex hook config has no commandWindows override', () => {
  const hooksPath = path.join(root, 'hooks', 'codex-hooks.json');
  const cfg = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
  for (const [event, groups] of Object.entries(cfg.hooks || {})) {
    for (const group of groups) {
      for (const hook of group.hooks || []) {
        if ('commandWindows' in hook) throw new Error(`${event} hook still sets commandWindows`);
      }
    }
  }
});

check('BITE PROOF: cross-harness check fails when the models entry is dropped', () => {
  const dir = mkProject({ [PERSONA]: { harness: 'commandcode', model: CMDC_MODEL } });
  try {
    const out = launchPrint(dir, ['pi', PERSONA]);
    if (out === `pi --approve --model ${PI_MODEL}\nenv: RIGHTHAND_PERSONA=${PERSONA}`) {
      throw new Error('dropping models still produced the pi model');
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

if (failed > 0) {
  console.error(`\nLaunch validation FAILED with ${failed} errors.`);
  process.exit(1);
}
console.log(`\nALL launch checks PASSED (${passed}).`);
