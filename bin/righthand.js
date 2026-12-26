#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { readState, writeState, getStateFile } = require('./state');
const { resolvePersonaName } = require('./persona-aliases');
const { readConfig, resolvePersona, formatResolution, ConfigError, SUPPORTED_DISPATCH_HARNESSES } = require('./persona-config');
const { formatCommand } = require('./launch');
const pkg = require('../package.json');
const root = path.resolve(__dirname, '..');
const profilesDir = path.join(root, 'profiles');

const harness = require('./harness');
const registry = require('../harness/registry');
const dc = require('./doctor-checks');
const HARNESSES = harness.HARNESSES;
const resolveHarness = harness.resolveHarness;
const resolveDestPath = harness.resolveDestPath;
const isInPath = harness.isInPath;
const skillsDir = harness.skillsDir;
const syncSkills = harness.syncSkills;
const listSkillNames = harness.listSkillNames;
const checkSkills = harness.checkSkills;

const IS_WIN = process.platform === 'win32';
const NATIVE_UPDATE_RETRY_DELAYS_MS = [500, 1000, 2000, 4000, 8000];

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Pass the whole command as one string with shell: true. Passing an argv
// array alongside shell: true triggers Node's DEP0190 deprecation warning.
function spawnHarnessCli(bin, argv, options) {
  return spawnSync([bin].concat(argv).join(' '), Object.assign({ shell: true }, options || {}));
}

const LAUNCH_USAGE = 'Usage: righthand launch [harness] <persona> [--cwd <dir>] [--print]';

const RETIRED_PERSONAS = ['editor','architect','backend','code-reviewer','devops','frontend','orchestrator','product-manager','security-auditor','test-engineer','web-performance-auditor','worker'];

// ---------------------------------------------------------------------------
// Persona helpers
// ---------------------------------------------------------------------------
// Legacy and role-word names resolve onto the canonical six, so a persona
// retired by the v2 compaction keeps working from a habit, a script, or a
// config written before the merge.
function canonicalPersona(name) {
  return resolvePersonaName(name).canonical;
}

function listProfiles() {
  if (!fs.existsSync(profilesDir)) return [];
  return fs.readdirSync(profilesDir)
    .filter(f => f.endsWith('.md'))
    .map(f => f.slice(0, -3))
    .sort();
}

function loadProfile(name) {
  const p = path.join(profilesDir, `${name}.md`);
  if (!fs.existsSync(p)) return null;
  return fs.readFileSync(p, 'utf8');
}

// Recursively copy files from src into dst. Add-only: it never deletes
// unrelated files that already live under dst. Silent no-op when src
// does not exist.
function copyDirRecursive(src, dst) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name);
    const d = path.join(dst, name);
    if (fs.statSync(s).isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

// Generated bundles may be directories (OpenCode plugins). Copy a directory
// tree instead of a single file so setup keeps working for both shapes.
function copyHarnessArtifact(srcPath, destPath) {
  if (fs.statSync(srcPath).isDirectory()) copyDirRecursive(srcPath, destPath);
  else fs.copyFileSync(srcPath, destPath);
}

// Profiles must sit in the same directory as the copied bundle files. A
// directory artifact keeps its files inside destPath; a file artifact keeps
// them beside destPath.
function profilesDestFor(srcPath, destPath) {
  const isDirectory = fs.existsSync(srcPath) && fs.statSync(srcPath).isDirectory();
  return path.join(isDirectory ? destPath : path.dirname(destPath), 'righthand-profiles');
}

// Move superseded flat bundles or copy-era installs aside instead of deleting
// them. OpenCode and OMP would otherwise load legacy copies alongside the
// native plugin. A manifest may add computed paths through legacyPaths().
function retireLegacyFiles(key, dryRun) {
  const h = HARNESSES[key];
  const m = getHarnessManifest(key);
  const candidates = [];
  if (h && h.legacyFiles) {
    for (const relative of h.legacyFiles) candidates.push(resolveDestPath(h, relative));
  }
  if (m && typeof m.legacyPaths === 'function') {
    for (const candidate of m.legacyPaths() || []) {
      if (candidate) candidates.push(candidate);
    }
  }
  if (candidates.length === 0) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const seen = new Set();
  for (const raw of candidates) {
    const source = path.resolve(raw);
    if (seen.has(source)) continue;
    seen.add(source);
    if (!fs.existsSync(source)) continue;
    const backup = source + '.bak-' + stamp;
    if (dryRun) console.log(`  → (dry run) retire ${source} → ${backup}`);
    else {
      fs.renameSync(source, backup);
      console.log(`  retired legacy file → ${backup}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Harness helpers
// ---------------------------------------------------------------------------
function getHarnessManifest(key) {
  return registry.getManifest(key);
}

function harnessContext() {
  return { dc, pkg, expected: pkg.version, cache: {} };
}

function firstManifestWithHook(hook) {
  for (const m of registry.listManifests()) {
    if (typeof m[hook] === 'function') return m;
  }
  return null;
}

function collectStrictHarnessData(ctx) {
  const out = [];
  for (const m of registry.listManifests()) {
    if (typeof m.strictData !== 'function') continue;
    out.push({
      key: m.key,
      label: m.strictLabel || m.key,
      requiresParsed: !!m.strictRequiresParsed,
      data: m.strictData(ctx),
    });
  }
  return out;
}

function runHarnessSkillsAndProfileCleanup(key, dryRun) {
  const m = getHarnessManifest(key);
  if (!m) return;
  if (typeof m.skillsTarget === 'function') {
    const res = syncSkills(key, { dryRun });
    for (const name of listSkillNames()) {
      const s = (res.skills && res.skills[name]) || { failed: 0 };
      const mark = s.failed > 0 ? '✗' : '✓';
      console.log(`  ${mark} ${name}${dryRun ? ' (dry run)' : ''}`);
      for (const p of (res.failed || []).filter((f) => f.startsWith(name + '/'))) {
        console.log(`    ✗ ${p}`);
      }
    }
    console.log(`  ✓ skills: ${res.written} written, ${res.unchanged} unchanged`);
  }
  if (typeof m.userProfilesDir === 'function') {
    const userProfilesDir = m.userProfilesDir();
    if (fs.existsSync(userProfilesDir)) {
      for (const retired of RETIRED_PERSONAS) {
        const retiredPath = path.join(userProfilesDir, retired + '.md');
        if (fs.existsSync(retiredPath)) {
          if (dryRun) {
            console.log(`  → (dry run) remove retired persona ${retired}`);
          } else {
            try {
              fs.unlinkSync(retiredPath);
              console.log(`  removed retired persona: ${retired}`);
            } catch (e) {
              console.log(`  warning: could not remove ${retiredPath}: ${e && e.message ? e.message : e}`);
            }
          }
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
function cmdVersion() {
  console.log(`righthand v${pkg.version}`);
}

function cmdInit() {
  const cwd = process.cwd();
  const rhDir = path.join(cwd, '.righthand');
  const dirs = ['.righthand/tickets', '.righthand/skills', '.righthand/state', '.righthand/prd', '.righthand/tasks', '.righthand/triage', '.righthand/architecture', '.righthand/council'];

  // Validate .righthand itself
  if (fs.existsSync(rhDir)) {
    const st = fs.statSync(rhDir);
    if (!st.isDirectory()) {
      console.error('Error: .righthand exists and is not a directory');
      process.exit(1);
    }
  }

  for (const rel of dirs) {
    const full = path.join(cwd, rel);
    if (fs.existsSync(full)) {
      const st = fs.statSync(full);
      if (!st.isDirectory()) {
        console.error(`Error: ${rel} exists and is not a directory`);
        process.exit(1);
      }
      console.log(`${rel} exists`);
    } else {
      fs.mkdirSync(full, { recursive: true });
      console.log(`${rel} created`);
    }
  }

  // .gitignore handling
  const giPath = path.join(cwd, '.gitignore');
  const line = '.righthand/';
  let giStatus = 'unchanged';
  if (!fs.existsSync(giPath)) {
    fs.writeFileSync(giPath, line + '\n');
    giStatus = 'updated';
  } else {
    const raw = fs.readFileSync(giPath, 'utf8');
    const lines = raw.split(/\r?\n/);
    const has = lines.some(l => l.trim() === line);
    if (!has) {
      let content = raw;
      if (content.length > 0 && !content.endsWith('\n')) content += '\n';
      content += line + '\n';
      fs.writeFileSync(giPath, content);
      giStatus = 'updated';
    }
  }
  console.log(`.gitignore ${giStatus}`);
}

function cmdHelp() {
  console.log(`
RightHand v${pkg.version} — specialist agent personas for coding harnesses

Usage: righthand [command] [args]

Persona Commands:
  list                     List all personas
  switch <persona>         Activate a persona
  off                      Deactivate current persona
  inject                   Print active persona prompt to stdout
  blast-radius [scope]     Map blast radius + triage (activates pinky)
  status                   Show active persona and setup harnesses

Setup Commands:
  init                     Initialize .righthand/ in current project
  setup <harness|all>      Install RightHand into a harness
  update <harness|all>    Re-sync copy files; run the native update command for the named harness, or every native harness with all
  doctor                   Check harness availability and setup health

Dispatch Commands:
  config [persona]         Resolve dispatch harness and model for a persona
  launch [harness] <persona> Launch an agent for a persona [--cwd <dir>] [--print]
  council [flags]       Multi-model council: review a diff, one-screen report

Harnesses: cmdc (commandcode), pi, omp, opencode, codex

Flags:
  -v, --version            Print version
  -h, --help               Print this help

Examples:
  righthand list
  righthand switch backend
  righthand off
  righthand setup pi
  righthand setup all
  righthand doctor
  righthand config code-reviewer
  righthand council --models pi,cmdc --print
`.trim());
}

function cmdList() {
  const names = listProfiles();
  const state = readState(process.cwd());
  const active = state.active ? canonicalPersona(state.active) : null;
  console.log('RightHand personas:');
  for (const n of names) {
    const mark = active === n ? ' [ACTIVE]' : '';
    console.log(`  - ${n}${mark}`);
  }
  console.log('\nUsage: righthand switch <name> | righthand off | righthand inject');
}

function cmdSwitch(name) {
  if (!name) {
    console.error('Usage: righthand switch <persona>');
    process.exit(1);
  }
  const names = listProfiles();
  const canonical = canonicalPersona(name);
  if (!names.includes(canonical)) {
    console.error(`Unknown persona: ${name}`);
    console.error(`Available: ${names.join(', ')}`);
    process.exit(1);
  }
  writeState({ active: canonical, updatedAt: new Date().toISOString() }, process.cwd());
  console.log(`Active persona set to: ${canonical}`);
}

function cmdOff() {
  writeState({ active: null, updatedAt: new Date().toISOString() }, process.cwd());
  console.log('Persona deactivated');
}

function cmdBlastRadius(scope) {
  const cwd = process.cwd();
  writeState({ active: 'pinky', updatedAt: new Date().toISOString() }, cwd);
  const raw = loadProfile('pinky');
  const m = raw ? /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw) : null;
  const body = m ? m[2].trim() : '';
  console.log('Active persona set to: pinky (scan)');
  if (scope) console.log('Scope: ' + scope);
  console.log('\nBlast-radius directive (read-only; run the triage-issue skill):\n');
  if (body) console.log(body + '\n');
  console.log('Write the triage to .righthand/triage/<issue>.md.');
}

function cmdInject() {
  const state = readState(process.cwd());
  if (!state.active) return;
  const active = canonicalPersona(state.active);
  const raw = loadProfile(active);
  if (!raw) return;
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  const body = m ? m[2] : raw;
  console.log(`## Active RightHand persona: ${active}\n\n${body.trim()}\n`);
}

function cmdStatus() {
  const cwd = process.cwd();
  const state = readState(cwd);

  if (state.active) {
    console.log(`Active persona : ${canonicalPersona(state.active)}`);
    if (state.updatedAt) console.log(`Last updated   : ${state.updatedAt}`);
  } else {
    console.log('Active persona : none');
    console.log('Run: righthand switch <persona>');
  }

  console.log('Setup harnesses:');
  const ctx = harnessContext();
  for (const [key, h] of Object.entries(HARNESSES)) {
    const m = getHarnessManifest(key);
    let info;
    if (m && typeof m.statusInfo === 'function') {
      info = m.statusInfo(ctx);
    } else if (h.type === 'copy') {
      const allExist = h.files.every(({ dest }) => fs.existsSync(resolveDestPath(h, dest)));
      info = { mark: allExist ? '✓' : '-', text: allExist ? 'set up' : 'not set up' };
    } else {
      const found = h.pathCheck && h.pathCheck.length > 0 && h.pathCheck.some((b) => isInPath(b));
      info = { mark: found ? '✓' : '-', text: found ? 'available' : 'not detected' };
    }
    console.log(`  ${info.mark} ${key}: ${info.text}`);
  }
}

function cmdConfig(personaArg) {
  const cwd = process.cwd();
  const names = listProfiles();
  const canonicalArg = personaArg ? canonicalPersona(personaArg) : null;
  let config;
  try {
    config = readConfig(cwd);
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(`Error: ${e.message}`);
      process.exit(2);
    }
    throw e;
  }

  const configPersonas = (config && config.personas) || {};
  for (const key of Object.keys(configPersonas)) {
    if (!names.includes(key) && !names.includes(canonicalPersona(key))) {
      console.error(`Warning: .righthand/persona.json configures unknown persona "${key}"`);
    }
  }

  const om = (function () {
    try {
      const pc = require('./persona-config');
      return pc.orchestratorModel();
    } catch {
      return null;
    }
  })();

  if (personaArg) {
    if (!names.includes(canonicalArg)) {
      console.error(`Unknown persona: ${personaArg}`);
      console.error(`Available: ${names.join(', ')}`);
      process.exit(1);
    }
    try {
      console.log(formatResolution(cwd, personaArg, { orchestratorModel: om, config: config }));
    } catch (e) {
      if (e instanceof ConfigError) {
        console.error(`Error: ${e.message}`);
        process.exit(2);
      }
      throw e;
    }
    return;
  }

  for (const n of names) {
    try {
      console.log(formatResolution(cwd, n, { orchestratorModel: om, config: config }));
    } catch (e) {
      if (e instanceof ConfigError) {
        console.error(`Error: ${e.message}`);
        process.exit(2);
      }
      throw e;
    }
  }
}

function cmdLaunch(personaName, opts) {
  opts = opts || {};
  if (!personaName) {
    console.error(LAUNCH_USAGE);
    process.exit(1);
  }

  let explicitHarnessKey = null;
  let explicitHarnessName = null;
  if (opts.harness) {
    explicitHarnessKey = resolveHarness(opts.harness);
    if (!explicitHarnessKey) {
      console.error(`Unknown harness: ${opts.harness}`);
      console.error(`Available: ${Object.keys(HARNESSES).join(', ')}`);
      process.exit(1);
    }
    const explicitManifest = getHarnessManifest(explicitHarnessKey);
    explicitHarnessName = (explicitManifest && (explicitManifest.dispatchAlias || explicitManifest.key)) || explicitHarnessKey;
  }

  // --cwd validation
  let targetCwd = process.cwd();
  if (opts.cwd) {
    let st = null;
    try { st = fs.statSync(opts.cwd); } catch { st = null; }
    if (!st || !st.isDirectory()) {
      console.error(`Error: --cwd does not exist or is not a directory: ${opts.cwd}`);
      process.exit(1);
    }
    targetCwd = opts.cwd;
  }

  const names = listProfiles();
  if (!names.includes(canonicalPersona(personaName))) {
    console.error(`Unknown persona: ${personaName}`);
    console.error(`Available: ${names.join(', ')}`);
    process.exit(1);
  }

  const cwd = process.cwd();
  let config;
  try {
    config = readConfig(cwd);
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(`Error: ${e.message}`);
      process.exit(2);
    }
    throw e;
  }

  const om = (function () {
    try {
      return require('./persona-config').orchestratorModel();
    } catch {
      return null;
    }
  })();

  let resolution;
  try {
    // An explicit harness position pins the harness for this launch only; the
    // config file is left untouched. resolvePersona drops a model that belongs
    // to another harness and only forwards a per-harness `models` entry.
    resolution = resolvePersona(cwd, personaName, {
      orchestratorModel: om,
      config: config,
      targetHarness: explicitHarnessName,
    });
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(`Error: ${e.message}`);
      process.exit(2);
    }
    throw e;
  }

  if (!SUPPORTED_DISPATCH_HARNESSES.includes(resolution.harness)) {
    console.error(`Error: persona "${personaName}" uses harness "${resolution.harness}", not supported for dispatch; supported: ${SUPPORTED_DISPATCH_HARNESSES.join(', ')}`);
    process.exit(2);
  }

  const resolvedHarnessKey = resolveHarness(resolution.harness);
  const launchManifest = resolvedHarnessKey ? getHarnessManifest(resolvedHarnessKey) : null;
  if (!launchManifest || typeof launchManifest.buildLaunch !== 'function') {
    console.error(`Error: harness "${resolution.harness}" has no launch builder declared`);
    process.exit(2);
  }
  const launch = launchManifest.buildLaunch(personaName, resolution);
  const bin = launch.bin;
  const args = launch.args;
  const launchEnv = launch.env || {};

  if (opts.print) {
    console.log(formatCommand(bin, args));
    for (const [key, value] of Object.entries(launchEnv)) console.log(`env: ${key}=${value}`);
    process.exit(0);
  }

  // Codex hook processes do not inherit RIGHTHAND_PERSONA, so a codex launch
  // hands the persona off through the state file the SessionStart/PreToolUse
  // hook already reads, then restores the previous file when the child exits.
  const handoffState = launchManifest.launchWritesState === true;
  const stateFile = getStateFile(targetCwd);
  let previousState = null;
  if (handoffState) {
    try { previousState = fs.readFileSync(stateFile, 'utf8'); } catch { previousState = null; }
    try {
      writeState({ active: personaName, updatedAt: new Date().toISOString() }, targetCwd);
    } catch (e) {
      console.error(`Error: unable to write launch persona state: ${e.message}`);
    }
  }
  const restoreLaunchState = () => {
    if (!handoffState) return;
    try {
      if (previousState !== null) {
        fs.mkdirSync(path.dirname(stateFile), { recursive: true });
        fs.writeFileSync(stateFile, previousState);
        return;
      }
      if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile);
      for (const dir of [path.dirname(stateFile), path.dirname(path.dirname(stateFile))]) {
        try {
          if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
        } catch {}
      }
    } catch {}
  };

  const { spawn } = require('child_process');
  let child;
  try {
    child = spawn(bin, args, { cwd: targetCwd, stdio: 'inherit', shell: IS_WIN, env: Object.assign({}, process.env, launchEnv) });
  } catch (e) {
    restoreLaunchState();
    console.error(`Error: unable to spawn ${bin}: ${e.message}`);
    process.exit(1);
  }
  child.on('error', (err) => {
    restoreLaunchState();
    console.error(`Error: unable to spawn ${bin}: ${err.message}`);
    process.exit(1);
  });
  child.on('exit', (code) => {
    restoreLaunchState();
    process.exit(code == null ? 1 : code);
  });
}

function readCouncilDiff(spec) {
  if (spec) {
    if (fs.existsSync(spec)) return fs.readFileSync(spec, 'utf8');
    return '';
  }
  const r = spawnSync('git', ['diff', 'HEAD~1'], { encoding: 'utf8', shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
  return (r && !r.error) ? (r.stdout || '') : '';
}

function guardPromptBody() {
  const raw = loadProfile('middle');
  const m = raw ? /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw) : null;
  return m ? m[2].trim() : '';
}

function parseFindingsBlock(text) {
  const start = text.indexOf('{');
  if (start === -1) return { regressions: [], contractViolations: [] };
  const seg = text.slice(start);
  let depth = 0;
  for (let i = 0; i < seg.length; i++) {
    if (seg[i] === '{') depth++;
    else if (seg[i] === '}') {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(seg.slice(0, i + 1)); } catch { break; }
      }
    }
  }
  return { regressions: [], contractViolations: [] };
}

function cmdCouncil(opts) {
  opts = opts || {};
  const engine = require('../harness/engine');
  const models = opts.models && opts.models.length ? opts.models : ['pi'];
  const run = !!opts.run;
  const diff = readCouncilDiff(opts.diff);
  const harnessKey = registry.defaultDispatchHarness() || SUPPORTED_DISPATCH_HARNESSES[0];
  const manifest = getHarnessManifest(harnessKey);
  const launchPerModel = models.map(function (model) {
    const spec = manifest && typeof manifest.buildLaunch === 'function'
      ? manifest.buildLaunch('middle', { model })
      : { bin: manifest ? manifest.bin : 'pi', args: ['--model', model], env: { RIGHTHAND_PERSONA: 'middle' } };
    return { model: model, spec: spec, command: formatCommand(spec.bin, spec.args), env: spec.env || {} };
  });

  if (!run) {
    const g = guardPromptBody();
    console.log('RightHand council (review-only; pass --run to launch the models)');
    console.log('Chairman: palm | guard persona: middle | models: ' + models.join(', '));
    console.log('Diff source: ' + (opts.diff || 'git diff HEAD~1'));
    console.log('Per-model guard launch commands:');
    for (const e of launchPerModel) {
      console.log('  ' + e.model + ' -> ' + e.command);
      for (const [k, v] of Object.entries(e.env)) console.log('    env ' + k + '=' + v);
    }
    if (g) console.log('\n--- Guard prompt (middle) ---\n' + g);
    return;
  }

  const { spawn } = require('child_process');
  const reviewers = launchPerModel.map(function (e) {
    return {
      review: function () {
        return new Promise(function (resolve) {
          let child;
          try {
            child = spawn(e.spec.bin, e.spec.args || [], { cwd: process.cwd(), env: Object.assign({}, process.env, e.env), stdio: ['ignore', 'pipe', 'pipe'] });
          } catch {
            resolve({ regressions: [], contractViolations: [] });
            return;
          }
          let out = '';
          child.stdout.on('data', function (d) { out += d; });
          child.on('error', function () { resolve({ regressions: [], contractViolations: [] }); });
          child.on('exit', function () { resolve(parseFindingsBlock(out)); });
        });
      },
    };
  });
  engine.councilReviewAsync({ harness: harnessKey, diff: diff, models: models, chairman: 'palm', reviewers: reviewers })
    .then(function (r) {
      const outDir = path.join(process.cwd(), '.righthand', 'council');
      fs.mkdirSync(outDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = path.join(outDir, stamp + '.md');
      fs.writeFileSync(file, r.report + '\n## Diff (head)\n\n' + ((diff || '(no diff)').slice(0, 4000)) + '\n', 'utf8');
      console.log(r.report);
      console.log('Wrote: ' + file);
    })
    .catch(function (err) {
      console.error('Council failed: ' + (err && err.message ? err.message : err));
      process.exit(1);
    });
}

function cmdSetup(target, opts) {
  opts = opts || {};
  const dryRun = !!opts.dryRun;
  const targets = target === 'all'
    ? Object.keys(HARNESSES)
    : target ? [resolveHarness(target)].filter(Boolean) : null;

  if (!targets || targets.length === 0) {
    console.error(`Unknown harness: ${target}`);
    console.error(`Available: ${Object.keys(HARNESSES).join(', ')}, all`);
    process.exit(1);
  }

  for (const key of targets) {
    const h = HARNESSES[key];
    console.log(`\n[${h.label}]`);

    if (h.type === 'spawn' || h.type === 'plugin') {
      const m = getHarnessManifest(key);
      // A manifest may own a multi-step install (Codex registers the
      // marketplace before adding the plugin from it); without the hook the
      // single install argv is the plan.
      const plan = m && typeof m.setupPlan === 'function' ? m.setupPlan(harnessContext()) : null;
      const argvs = plan && Array.isArray(plan.argvs) && plan.argvs.length > 0 ? plan.argvs : [h.args];
      if (!isInPath(h.bin)) {
        console.log(`  ✗ "${h.bin}" not found in PATH — install ${h.label} first`);
        continue;
      }
      if (dryRun) {
        for (const args of argvs) {
          console.log(`  → (dry run) ${h.bin} ${args.join(' ')}`);
        }
        retireLegacyFiles(key, dryRun);
      } else {
        let installed = true;
        for (const args of argvs) {
          console.log(`  → running: ${h.bin} ${args.join(' ')}`);
          const r = spawnHarnessCli(h.bin, args, { stdio: 'inherit' });
          if (r.status !== 0) {
            console.log(`  ✗ install failed (exit ${r.status})`);
            installed = false;
            break;
          }
        }
        if (installed) {
          console.log(`  ✓ installed via ${h.bin}`);
          // Retire stale copy-era files only after the native install
          // succeeded, so a missing or failing harness CLI never strands
          // the old extension behind a .bak- backup.
          retireLegacyFiles(key, dryRun);
        }
      }
      runHarnessSkillsAndProfileCleanup(key, dryRun);
    } else if (h.type === 'copy') {
      retireLegacyFiles(key, dryRun);
      const syncedProfileDirs = new Set();
      for (const { src, dest } of h.files) {
        const srcPath = path.join(root, src);
        const destPath = resolveDestPath(h, dest);
        if (!fs.existsSync(srcPath)) {
          console.log(`  ✗ source not found: ${src}`);
          continue;
        }
        // Ship the persona tree next to the copied bundle so the runtime
        // getPackageProfilesDir() finds the shipped personas instead of
        // falling back to the user's home tree.
        const profilesDest = profilesDestFor(srcPath, destPath);
        if (dryRun) {
          console.log(`  ✓ (dry run) ${destPath}`);
          if (!syncedProfileDirs.has(profilesDest) && fs.existsSync(profilesDir)) {
            syncedProfileDirs.add(profilesDest);
            console.log(`  ✓ (dry run) ${profilesDest}`);
          }
          continue;
        }
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        copyHarnessArtifact(srcPath, destPath);
        console.log(`  ✓ copied → ${destPath}`);
        if (!syncedProfileDirs.has(profilesDest) && fs.existsSync(profilesDir)) {
          syncedProfileDirs.add(profilesDest);
          copyDirRecursive(profilesDir, profilesDest);
          console.log(`  ✓ copied profiles → ${profilesDest}`);
        }
      }
      runHarnessSkillsAndProfileCleanup(key, dryRun);
    }
  }
}

// Native update for one harness. The manifest's updatePlan hook (when it
// exists) owns the update argv and the setup gate that precedes it; a
// manifest without the hook falls back to re-running its install argv, which
// the harness package manager treats as an update. Skills stay re-synced in
// both cases so portable skills never drift behind the native package.
function runNativeUpdate(key, dryRun) {
  const h = HARNESSES[key];
  const m = getHarnessManifest(key);
  const plan = m && typeof m.updatePlan === 'function' ? m.updatePlan(harnessContext()) : null;
  // Multi-argv plans (Codex: refresh the marketplace, then re-add the
  // plugin) fall back to the single install argv when the manifest declares
  // nothing.
  const argvs = plan ? (Array.isArray(plan.argvs) && plan.argvs.length > 0 ? plan.argvs : [plan.argv]) : [h.args];
  console.log(plan ? `\n[${h.label}]` : `\n[${h.label}] — updating via package manager`);
  if (plan && plan.skip) {
    console.log('  ' + plan.skip);
    return;
  }
  if (!isInPath(h.bin)) {
    console.log(`  ✗ "${h.bin}" not found in PATH`);
    return;
  }
  if (dryRun) {
    for (const argv of argvs) {
      console.log(`  → (dry run) ${h.bin} ${argv.join(' ')}`);
    }
  } else {
    const retryOn = plan && plan.retryOn;
    let failed = null;
    for (const argv of argvs) {
      let r;
      if (retryOn) {
        // Buffer output so a transient host error (for example OpenCode still
        // loading a fresh plugin) retries instead of printing noise to the user.
        for (let attempt = 0; ; attempt++) {
          r = spawnHarnessCli(h.bin, argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
          const output = `${r.stdout || ''}${r.stderr || ''}`;
          const retryable = (r.status !== 0 || r.error) && output.indexOf(retryOn) !== -1;
          if (!retryable || attempt >= NATIVE_UPDATE_RETRY_DELAYS_MS.length) break;
          sleepSync(NATIVE_UPDATE_RETRY_DELAYS_MS[attempt]);
        }
        if (r.stdout) process.stdout.write(r.stdout);
        if (r.stderr) process.stderr.write(r.stderr);
      } else {
        r = spawnHarnessCli(h.bin, argv, { stdio: 'inherit' });
      }
      if (r.error) {
        failed = r.error.message;
        break;
      }
      if (r.status !== 0) {
        failed = r.status;
        break;
      }
    }
    console.log(failed === null ? '  ✓ updated' : `  ✗ update failed (exit ${failed})`);
  }
  runHarnessSkillsAndProfileCleanup(key, dryRun);
}

function cmdUpdate(target, opts) {
  opts = opts || {};
  const dryRun = !!opts.dryRun;

  // Target resolution mirrors setup: `all` means every harness, an explicit
  // harness means that one. A bare `righthand update` keeps its historical
  // copy re-sync scope only: no native package updates without a named
  // target, so it never mutates installs the user did not ask for.
  const targetKeys = target && target !== 'all'
    ? [resolveHarness(target)].filter(Boolean)
    : null;
  const copyCandidates = targetKeys === null
    ? Object.keys(HARNESSES).filter(k => HARNESSES[k]?.type === 'copy')
    : targetKeys.filter(k => HARNESSES[k]?.type === 'copy');
  const nativeTargets = target === 'all'
    ? Object.keys(HARNESSES).filter(k => HARNESSES[k]?.type === 'spawn' || HARNESSES[k]?.type === 'plugin')
    : targetKeys === null
      ? []
      : targetKeys.filter(k => HARNESSES[k]?.type !== 'copy');

  // Check if any copy harness has existing destination files
  const existingCopy = copyCandidates.filter(key => {
    const h = HARNESSES[key];
    return (h.files || []).some(({ dest }) => fs.existsSync(resolveDestPath(h, dest)));
  });

  if (copyCandidates.length > 0 && existingCopy.length === 0 && nativeTargets.length === 0) {
    console.log('No harness files found. Run: righthand setup <harness>');
    return;
  }

  if (existingCopy.length > 0) {
    console.log('Re-syncing harness files...');
    for (const key of existingCopy) {
      const h = HARNESSES[key];
      console.log(`\n[${h.label}]`);
      retireLegacyFiles(key, dryRun);
      const syncedProfileDirs = new Set();
      for (const { src, dest } of h.files) {
        const srcPath = path.join(root, src);
        const destPath = resolveDestPath(h, dest);
        if (!fs.existsSync(srcPath)) {
          console.log(`  ✗ source not found: ${src}`);
          continue;
        }
        if (!fs.existsSync(path.dirname(destPath))) {
          console.log(`  ✗ dest folder not found: ${path.dirname(destPath)} (run setup first?)`);
          continue;
        }
        if (!fs.existsSync(destPath)) {
          // only re-sync existing files
          continue;
        }
        if (dryRun) {
          console.log(`  ✓ (dry run) ${destPath}`);
          continue;
        }
        copyHarnessArtifact(srcPath, destPath);
        console.log(`  ✓ updated → ${destPath}`);
        const profilesDest = profilesDestFor(srcPath, destPath);
        if (!syncedProfileDirs.has(profilesDest) && fs.existsSync(profilesDir)) {
          syncedProfileDirs.add(profilesDest);
          copyDirRecursive(profilesDir, profilesDest);
          console.log(`  ✓ updated profiles → ${profilesDest}`);
        }
      }
      runHarnessSkillsAndProfileCleanup(key, dryRun);
    }
  }

  for (const key of nativeTargets) {
    runNativeUpdate(key, dryRun);
  }

  if (existingCopy.length === 0 && nativeTargets.length === 0) {
    if (copyCandidates.length > 0) {
      console.log('No harness files found. Run: righthand setup <harness>');
    } else {
      console.log('No copy harness files to re-sync. Native updates run per harness: righthand update <harness>.');
    }
  }
}

function cmdDoctor() {
  const cwd = process.cwd();
  const strict = process.argv.includes('--strict');

  console.log(`RightHand Doctor v${pkg.version}`);
  console.log('\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\n');

  const ctx = harnessContext();
  const skillNames = listSkillNames();

  // Check skills only for harnesses actually set up here: a native-only OMP
  // or OpenCode install owns its own skills target, and Pi bundles the
  // package's pi.skills tree without syncing a separate copy.
  const activeSkillChecks = [];
  for (const [key, h] of Object.entries(HARNESSES)) {
    const m = getHarnessManifest(key);
    if (!m) continue;
    let setup = false;
    if (typeof m.statusInfo === 'function') {
      const info = m.statusInfo(ctx);
      setup = !!(info && info.mark === '\u2713');
    }
    if (!setup && typeof m.contributesAnySetup === 'function') setup = !!m.contributesAnySetup(ctx);
    if (!setup && h.type === 'copy') {
      setup = (h.files || []).length > 0 && h.files.every(({ dest }) => fs.existsSync(resolveDestPath(h, dest)));
    }
    if (!setup) continue;
    if (m.skillsBundled === true) {
      activeSkillChecks.push({ key, bundled: true, installed: skillNames.length, total: skillNames.length, missingOrStale: [] });
    } else if (typeof m.skillsTarget === 'function') {
      activeSkillChecks.push(Object.assign({ key, bundled: false }, checkSkills({ harness: key })));
    }
  }

  // Package health
  const profileCount = listProfiles().length;
  const skillCount = fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir).filter(f => !f.startsWith('.')).length : 0;
  console.log('Package:');
  console.log(`  ✓ righthand  v${pkg.version}`);
  console.log(`  ${profileCount > 0 ? '✓' : '✗'} profiles   ${profileCount} personas`);
  console.log(`  ${skillCount > 0 ? '✓' : '✗'} skills     ${skillCount} skills`);
  let skillStatus;
  if (activeSkillChecks.length === 0) {
    // No harness detected: keep the legacy fallback so doctor still points at
    // the default copy target.
    skillStatus = checkSkills();
    const skillOk = skillStatus.total > 0 && skillStatus.installed === skillStatus.total;
    console.log(`  ${skillOk ? '✓' : '✗'} skills installed: ${skillStatus.installed}/${skillStatus.total}`);
    if (skillStatus.missingOrStale.length > 0) {
      console.log(`             missing/stale: ${skillStatus.missingOrStale.join(', ')}`);
    }
  } else {
    const missing = new Set();
    let installedMin = skillNames.length;
    let total = skillNames.length;
    for (const st of activeSkillChecks) {
      const ok = st.total > 0 && st.installed === st.total;
      const suffix = st.bundled ? ' (bundled in package)' : '';
      console.log(`  ${ok ? '✓' : '✗'} skills installed (${st.key}): ${st.installed}/${st.total}${suffix}`);
      if (st.missingOrStale.length > 0) {
        console.log(`             missing/stale: ${st.missingOrStale.join(', ')}`);
        for (const name of st.missingOrStale) missing.add(name);
      }
      if (!st.bundled) {
        total = st.total;
        installedMin = Math.min(installedMin, st.installed);
      }
    }
    skillStatus = { installed: installedMin, total: total, missingOrStale: Array.from(missing) };
  }

  // Persona config + mod health
  console.log('\nPersona config & mod:');
  const pcResult = dc.checkPersonaConfig(cwd);
  if (pcResult.status === 'missing') {
    console.log('  - persona config: none');
  } else if (pcResult.status === 'error') {
    console.log(`  ✗ persona config: ${pcResult.path} ${pcResult.message}`);
  } else {
    console.log(`  ✓ persona config: ${pcResult.path} (${pcResult.entries} entries)`);
  }
  for (const name of pcResult.unknownPersonas) {
    console.log(`  - unknown persona: ${name}`);
  }
  for (const h of pcResult.unsupportedHarnesses) {
    console.log(`  - unsupported harness: ${h.persona} ${h.harness}`);
  }

  for (const m of registry.listManifests()) {
    if (typeof m.doctorModLines !== 'function') continue;
    for (const line of m.doctorModLines(ctx)) console.log(line);
  }

  // Harness PATH check
  console.log('\nHarness PATH:');
  for (const [key, h] of Object.entries(HARNESSES)) {
    const m = getHarnessManifest(key);
    if (h.pathCheck && h.pathCheck.length > 0) {
      const found = h.pathCheck.some(b => isInPath(b));
      const displayBin = h.pathCheck.join(' / ');
      const extra = m && typeof m.pathNote === 'string' ? m.pathNote : '';
      console.log(`  ${found ? '✓' : '✗'} ${displayBin.padEnd(12)} ${found ? 'found' : 'not in PATH'}${extra}`);
    } else {
      console.log(`  - ${key.padEnd(12)} auto-discovered (no binary)`);
    }
  }

  // Setup status
  console.log('\nSetup Status (this project):');
  console.log(`  righthand initialized: ${fs.existsSync(path.join(cwd, '.righthand', 'tickets')) ? 'yes' : 'no'}`);

  let anySetup = false;

  for (const [key, h] of Object.entries(HARNESSES)) {
    const m = getHarnessManifest(key);
    if (m && typeof m.doctorSetupLines === 'function') {
      const res = m.doctorSetupLines(ctx);
      for (const line of res.lines) console.log(line);
      if (res.anySetup) anySetup = true;
      continue;
    }
    if (h.type === 'copy') {
      const allExist = h.files.every(({ dest }) => fs.existsSync(resolveDestPath(h, dest)));
      const status = allExist ? '✓' : '✗';
      if (allExist) anySetup = true;
      console.log(`  ${status} ${key.padEnd(10)} ${allExist ? 'files present' : 'not set up'}`);
      for (const { dest } of h.files) {
        const destPath = resolveDestPath(h, dest);
        const exists = fs.existsSync(destPath);
        console.log(`             ${exists ? '✓' : '✗'} ${destPath}`);
      }
      if (!allExist) {
        console.log(`             Run: righthand setup ${key}`);
      }
      if (h.legacyFiles) {
        const stale = h.legacyFiles
          .map(p => path.isAbsolute(p) ? p : path.join(os.homedir(), p))
          .filter(p => fs.existsSync(p));
        if (stale.length > 0) {
          console.log(`             ⚠ legacy stale install found (remove manually):`);
          for (const p of stale) console.log(`               ${p}`);
        }
      }
    } else if (h.type === 'spawn') {
      const found = h.pathCheck && h.pathCheck.length > 0 ? h.pathCheck.some(b => isInPath(b)) : false;
      console.log(`  ${found ? '✓' : '✗'} ${key.padEnd(10)} ${found ? 'available' : 'not in PATH'}`);
      if (typeof m.contributesAnySetup === 'function') {
        if (m.contributesAnySetup(ctx)) anySetup = true;
      }
    }
  }
  console.log(`  ${anySetup ? '✓' : '-'} any harness setup: ${anySetup ? 'detected' : 'none detected'}`);

  // Active persona
  const state = readState(cwd);
  console.log(`\nActive Persona: ${state.active ? `${state.active}` : 'none'}`);

  // Legacy user profiles (informational only)
  const legacyOwner = firstManifestWithHook('userProfilesDir');
  if (legacyOwner) {
    const legacyUserDir = legacyOwner.userProfilesDir();
    if (fs.existsSync(legacyUserDir)) {
      let legacyFiles = [];
      try {
        legacyFiles = fs.readdirSync(legacyUserDir).filter((f) => f.endsWith('.md') && !f.startsWith('.'));
      } catch {
        legacyFiles = [];
      }
      const legacyNames = legacyFiles.map((f) => f.slice(0, -3));
      const retiredFound = legacyNames.filter((n) => RETIRED_PERSONAS.indexOf(n) !== -1);
      const shippedSet = new Set(listProfiles());
      const shadowing = legacyNames.filter((n) => shippedSet.has(n));
      console.log(`\nLegacy user profiles (${legacyUserDir}): ${legacyFiles.length} files`);
      if (retiredFound.length > 0) console.log(`  retired: ${retiredFound.join(', ')}`);
      if (shadowing.length > 0) console.log(`  shadow shipped: ${shadowing.join(', ')}`);
    }
  }

  const strictFailures = dc.collectStrictFailures({
    personaConfig: pcResult,
    skills: skillStatus,
    harnesses: collectStrictHarnessData(ctx)
  });
  if (strict && strictFailures.length > 0) process.exit(1);
  if (strict) process.exit(0);
}

// ---------------------------------------------------------------------------
// CLI routing
// ---------------------------------------------------------------------------
const argv = process.argv.slice(2);
const cmd = argv[0];
const dryRun = argv.includes('--dry-run');
const positional = argv.filter((a) => !a.startsWith('--'));
const arg = positional[1];

if (!cmd || cmd === 'list') {
  cmdList();
} else if (cmd === 'switch') {
  cmdSwitch(arg);
} else if (cmd === 'off') {
  cmdOff();
} else if (cmd === 'blast-radius') {
  cmdBlastRadius(arg);
} else if (cmd === 'inject') {
  cmdInject();
} else if (cmd === 'status') {
  cmdStatus();
} else if (cmd === 'init') {
  cmdInit();
} else if (cmd === 'setup') {
  cmdSetup(positional[1] || 'all', { dryRun });
} else if (cmd === 'update') {
  cmdUpdate(positional[1], { dryRun });
} else if (cmd === 'doctor') {
  cmdDoctor();
} else if (cmd === 'config') {
  cmdConfig(arg);
} else if (cmd === 'launch') {
  const rest = argv.slice(1);
  const launchPositional = [];
  let cwdOpt = null;
  let print = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--print') {
      print = true;
    } else if (a === '--cwd') {
      if (i + 1 >= rest.length) {
        console.error('Error: missing argument for --cwd');
        process.exit(1);
      }
      cwdOpt = rest[++i];
    } else if (!a.startsWith('--')) {
      launchPositional.push(a);
    }
  }
  if (launchPositional.length > 2) {
    console.error(LAUNCH_USAGE);
    process.exit(1);
  }
  const launchHarness = launchPositional.length === 2 ? launchPositional[0] : null;
  const personaName = launchPositional.length === 2 ? launchPositional[1] : launchPositional[0];
  cmdLaunch(personaName, { cwd: cwdOpt, print, harness: launchHarness });
} else if (cmd === 'council') {
  const rest = argv.slice(1);
  let modelsList = [];
  let diffSpec = null;
  let run = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--models') { const v = rest[++i] || ''; modelsList = v.split(',').filter(Boolean); }
    else if (a === '--diff') { diffSpec = rest[++i] || null; }
    else if (a === '--run') run = true;
  }
  cmdCouncil({ models: modelsList, diff: diffSpec, run: run });
} else if (cmd === '-v' || cmd === '--version' || cmd === 'version') {
  cmdVersion();
} else if (cmd === '-h' || cmd === '--help' || cmd === 'help') {
  cmdHelp();
} else {
  console.error(`Unknown command: ${cmd}`);
  console.error('Run: righthand --help');
  process.exit(1);
}