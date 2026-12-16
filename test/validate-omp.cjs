'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { bundle } = require('../scripts/bundle-harness.js');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const extensionPath = path.join(root, 'dist', '.omp', 'extensions', 'righthand.js');
if (!fs.existsSync(extensionPath)) {
  console.error('Missing dist/.omp/extensions/righthand.js - run npm run build first');
  process.exit(1);
}

let failed = 0;
function check(name, condition) {
  if (condition) console.log(`OK: ${name}`);
  else {
    console.error(`FAIL: ${name}`);
    failed++;
  }
}

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-omp-'));
const repoDir = path.join(base, 'repo');
const profilesDir = path.join(repoDir, 'profiles');
const statePath = path.join(repoDir, '.righthand', 'state', 'active-persona.json');
const userHome = path.join(base, 'user-home');
const previousHome = process.env.USERPROFILE;
const previousHomePosix = process.env.HOME;
const previousCwd = process.cwd();
const previousScratchpad = process.env.COMMANDCODE_SCRATCHPAD;

try {
  fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });
  fs.mkdirSync(profilesDir, { recursive: true });
  fs.mkdirSync(path.join(repoDir, '.righthand', 'state'), { recursive: true });
  fs.mkdirSync(path.join(userHome, '.commandcode', 'profiles'), { recursive: true });
  fs.cpSync(path.join(root, 'profiles'), profilesDir, { recursive: true });
  fs.writeFileSync(path.join(statePath), JSON.stringify({ active: null }));
  fs.writeFileSync(path.join(userHome, '.commandcode', 'profiles', 'custom-user-persona.md'),
    '---\nname: custom-user-persona\nrole: User Custom Persona\nmode: readonly\n---\nUser-tier persona');
  process.env.USERPROFILE = userHome;
  process.env.HOME = userHome;

  // OMP now installs under the OMP home tree (~/.omp/agent or $PI_CONFIG_DIR/agent),
  // not in the project cwd.
  const { HARNESSES, resolveDestBase } = require('../bin/harness');
  const ompManifest = require('../harness/omp/manifest.js');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  check('omp manifest declares a native plugin install (no copied files)',
    HARNESSES.omp.type === 'plugin' &&
    HARNESSES.omp.bin === 'omp' &&
    JSON.stringify(HARNESSES.omp.args) === JSON.stringify(['plugin', 'install', '@agirahman/righthand']) &&
    HARNESSES.omp.packageSpec === '@agirahman/righthand' &&
    HARNESSES.omp.pathCheck.includes('omp') &&
    !HARNESSES.omp.files);
  check('root package metadata declares the OMP extension entry',
    pkg.omp && JSON.stringify(pkg.omp.extensions) === JSON.stringify(['./.omp/extensions/righthand.ts']) &&
    fs.existsSync(path.join(root, '.omp', 'extensions', 'righthand.ts')));
  check('resolveDestBase resolves omp under the OMP home tree',
    resolveDestBase(HARNESSES.omp) === path.join(userHome, '.omp'));
  const previousPiConfigDir = process.env.PI_CONFIG_DIR;
  const previousOmpProfile = process.env.OMP_PROFILE;
  const previousPiProfile = process.env.PI_PROFILE;
  const previousPiCodingAgentDir = process.env.PI_CODING_AGENT_DIR;
  delete process.env.OMP_PROFILE;
  delete process.env.PI_PROFILE;
  delete process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CONFIG_DIR = 'pi-config';
  check('resolveDestBase and skillsTarget honor PI_CONFIG_DIR as a folder name under home',
    resolveDestBase(HARNESSES.omp) === path.join(userHome, 'pi-config') &&
    ompManifest.skillsTarget({}) === path.join(userHome, 'pi-config', 'agent', 'skills'));
  process.env.OMP_PROFILE = 'work';
  check('omp profile mode resolves the profile agent tree and copies with PI_CODING_AGENT_DIR ignored',
    ompManifest.skillsTarget({}) === path.join(userHome, 'pi-config', 'profiles', 'work', 'agent', 'skills') &&
    ompManifest.legacyPaths({}).includes(path.join(userHome, 'pi-config', 'profiles', 'work', 'agent', 'extensions', 'righthand.ts')));
  delete process.env.OMP_PROFILE;
  process.env.PI_CODING_AGENT_DIR = path.join(base, 'custom-agent');
  check('omp default mode honors PI_CODING_AGENT_DIR and retires its legacy extension',
    ompManifest.skillsTarget({}) === path.join(base, 'custom-agent', 'skills') &&
    ompManifest.legacyPaths({}).includes(path.join(base, 'custom-agent', 'extensions', 'righthand.ts')));
  delete process.env.PI_CODING_AGENT_DIR;
  if (previousPiConfigDir === undefined) delete process.env.PI_CONFIG_DIR;
  else process.env.PI_CONFIG_DIR = previousPiConfigDir;
  if (previousOmpProfile === undefined) delete process.env.OMP_PROFILE;
  else process.env.OMP_PROFILE = previousOmpProfile;
  if (previousPiProfile === undefined) delete process.env.PI_PROFILE;
  else process.env.PI_PROFILE = previousPiProfile;
  if (previousPiCodingAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousPiCodingAgentDir;
  check('omp skillsTarget defaults to ~/.omp/agent/skills',
    ompManifest.skillsTarget({}) === path.join(userHome, '.omp', 'agent', 'skills'));
  check('omp skillsTarget prefers explicit target options',
    ompManifest.skillsTarget({ dest: 'x' }) === 'x' &&
    ompManifest.skillsTarget({ home: 'y' }) === path.join('y', '.omp', 'agent', 'skills'));

  // setup omp must install the plugin through OMP's native CLI (never copy
  // extension files into the home tree), sync package skills, and leave the
  // project directory untouched. The fake `omp` records every invocation.
  const cliDir = path.join(base, 'cli');
  const projectDir = path.join(base, 'project');
  fs.mkdirSync(projectDir, { recursive: true });
  for (const name of ['bin', 'harness', 'profiles', 'skills']) {
    fs.cpSync(path.join(root, name), path.join(cliDir, name), { recursive: true });
  }
  fs.copyFileSync(path.join(root, 'package.json'), path.join(cliDir, 'package.json'));

  const fakeBin = path.join(base, 'fakebin');
  const ompLog = path.join(base, 'omp.log');
  const listFixture = path.join(base, 'omp-list.json');
  fs.mkdirSync(fakeBin, { recursive: true });
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(fakeBin, 'omp.cmd'),
      '@echo off\r\n' +
      'if defined RH_OMP_FAIL_INSTALL exit /b 1\r\n' +
      '>>"%RH_OMP_LOG%" echo %*\r\n' +
      'if "%~1"=="plugin" if "%~2"=="list" (\r\n' +
      '  if exist "%RH_OMP_LIST_FIXTURE%" (type "%RH_OMP_LIST_FIXTURE%") else (echo {"npm":[],"marketplace":[]})\r\n' +
      ')\r\n' +
      'exit /b 0\r\n', 'utf8');
  } else {
    const executable = path.join(fakeBin, 'omp');
    fs.writeFileSync(executable, [
      '#!/bin/sh',
      '[ -n "$RH_OMP_FAIL_INSTALL" ] && exit 1',
      'printf \'%s\\n\' "$*" >> "$RH_OMP_LOG"',
      'if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then',
      '  if [ -n "$RH_OMP_LIST_FIXTURE" ] && [ -f "$RH_OMP_LIST_FIXTURE" ]; then',
      '    cat "$RH_OMP_LIST_FIXTURE"',
      '  else',
      '    printf \'{"npm":[],"marketplace":[]}\'',
      '  fi',
      'fi',
      'exit 0',
      '',
    ].join('\n'), 'utf8');
    fs.chmodSync(executable, 0o755);
  }
  const separator = process.platform === 'win32' ? ';' : ':';
  const runCli = (args, extraEnv) => spawnSync(process.execPath, [path.join(cliDir, 'bin', 'righthand.js'), ...args], {
    cwd: projectDir,
    env: {
      ...process.env,
      USERPROFILE: userHome,
      HOME: userHome,
      PATH: fakeBin + separator + (process.env.PATH || ''),
      RH_OMP_LOG: ompLog,
      RH_OMP_LIST_FIXTURE: listFixture,
      ...(extraEnv || {}),
    },
    encoding: 'utf8',
  });
  const invocations = () => fs.existsSync(ompLog)
    ? fs.readFileSync(ompLog, 'utf8').trim().split(/\r?\n/).filter((line) => line !== '')
    : [];
  const logged = (needle) => invocations().some((line) => line.includes(needle));

  // A stale copy-based install from an older release must be retired when the
  // native setup runs, so OMP never loads the same extension twice — but only
  // after the native install succeeds, so a failing CLI cannot strand it.
  const staleDir = path.join(userHome, '.omp', 'agent', 'extensions');
  fs.mkdirSync(staleDir, { recursive: true });
  fs.writeFileSync(path.join(staleDir, 'righthand.ts'), '// stale copy-era extension\n');

  const failedSetup = runCli(['setup', 'omp'], { RH_OMP_FAIL_INSTALL: '1' });
  check('setup omp with a failing native installer reports the failure',
    failedSetup.stdout.includes('\u2717 install failed (exit 1)') && !failedSetup.stdout.includes('installed via omp'));
  check('a failed install leaves the stale extension intact with no retirement backup',
    fs.existsSync(path.join(staleDir, 'righthand.ts')) === true &&
    fs.readdirSync(staleDir).every((f) => !f.includes('.bak-')));

  const setup = runCli(['setup', 'omp']);
  check('setup omp exits 0 and reports the native install',
    setup.status === 0 &&
    setup.stdout.includes('omp plugin install @agirahman/righthand') &&
    setup.stdout.includes('\u2713 installed via omp'));
  check('setup omp invokes OMP\u2019s native installer exactly once',
    logged('plugin install @agirahman/righthand') &&
    invocations().filter((line) => line.includes('plugin install')).length === 1);
  check('setup omp retires the stale copy-era extension with a .bak- backup and copies no extension in',
    !fs.existsSync(path.join(staleDir, 'righthand.ts')) &&
    fs.readdirSync(staleDir).some((f) => f.startsWith('righthand.ts.bak-')));
  const skillsRoot = path.join(userHome, '.omp', 'agent', 'skills');
  check('setup omp syncs package skills to ~/.omp/agent/skills',
    fs.existsSync(skillsRoot) &&
    fs.readdirSync(skillsRoot).filter((n) => !n.startsWith('.')).length > 0);
  check('setup omp writes nothing into the project directory',
    !fs.existsSync(path.join(projectDir, '.omp')));

  const callCount = invocations().length;
  const missingUpdate = runCli(['update', 'omp']);
  check('update omp without an install reports the missing plugin and mutates nothing',
    missingUpdate.status === 0 &&
    missingUpdate.stdout.includes('plugin not installed. Run: righthand setup omp') &&
    invocations().length === callCount + 1 &&
    !logged('plugin upgrade'));

  fs.writeFileSync(listFixture, JSON.stringify({
    npm: [{ name: '@agirahman/righthand', version: pkg.version, enabled: true }],
    marketplace: [],
  }));
  const update = runCli(['update', 'omp']);
  const upgrades = invocations().filter((line) => line.includes('plugin upgrade'));
  check('update omp upgrades the recorded package target',
    update.status === 0 && update.stdout.includes('\u2713 updated') &&
    upgrades.length === 1 && upgrades[0].includes('plugin upgrade @agirahman/righthand'));
  check('update omp re-syncs skills after the native upgrade',
    update.stdout.includes('skills: ') &&
    fs.existsSync(skillsRoot));

  const skillTotal = fs.readdirSync(path.join(root, 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).length;
  const doctorOmp = runCli(['doctor']);
  check('doctor checks skills at the active omp target',
    doctorOmp.stdout.includes(`skills installed (omp): ${skillTotal}/${skillTotal}`));

  fs.writeFileSync(listFixture, JSON.stringify({
    npm: [],
    marketplace: [{ id: 'righthand@righthand', entries: [{ version: pkg.version }], scope: 'user' }],
  }));
  const mktUpdate = runCli(['update', 'omp']);
  check('a marketplace-era install still detects and upgrades by package name',
    mktUpdate.status === 0 &&
    mktUpdate.stdout.includes('\u2713 updated') &&
    logged('plugin upgrade @agirahman/righthand'));

  const handlers = new Map();
  let command;
  const statuses = [];
  const notifications = [];
  const extension = require(extensionPath).default;
  extension({
    on(name, handler) { handlers.set(name, handler); },
    registerCommand(name, config) { command = { name, config }; },
  });
  const ctx = {
    cwd: repoDir,
    ui: {
      setStatus(key, value) { statuses.push({ key, value }); },
      notify(message, level) { notifications.push({ message, level }); },
      select: undefined,
    },
  };

  check('default export is a function', typeof extension === 'function');
  check('lifecycle and tool_call hooks registered',
    ['session_start', 'session_shutdown', 'before_agent_start', 'tool_call'].every((name) => handlers.has(name)));
  check('righthand command registered', command?.name === 'righthand');
  check('command description preserved', command?.config.description === 'Manage RightHand active persona (list, off, <name>)');

  process.chdir(repoDir);
  const completions = command.config.getArgumentCompletions('');
  const completionNames = completions?.map((item) => item.value) || [];
  check('completions include list, off, all shipped personas and user persona',
    ['list', 'off', 'middle', 'thumb', 'custom-user-persona'].every((name) => completionNames.includes(name)) && completionNames.length === 9);
  process.chdir(previousCwd);

  const toolCall = (toolName, input) => handlers.get('tool_call')({ type: 'tool_call', toolCallId: 'test', toolName, input }, ctx);
  fs.writeFileSync(statePath, JSON.stringify({ active: 'middle' }));
  const readonlyDecisions = {
    'write src/file.ts': toolCall('write', { path: 'src/file.ts', content: 'x' })?.block === true,
    'write report': toolCall('write', { path: '.righthand/tickets/T70/reports/result.md', content: 'x' })?.block === true,
    'bash rm -rf src/file.ts': toolCall('bash', { command: 'rm -rf src/file.ts' })?.block === true,
    'bash process substitution': toolCall('bash', { command: 'cat <(rm -rf src/file.ts)' })?.block === true,
    read: toolCall('read', { path: 'src/file.ts' })?.block === true,
    grep: toolCall('grep', { pattern: 'x' })?.block === true,
    glob: toolCall('glob', { pattern: '**/*.ts' })?.block === true,
  };
  check('readonly write src/file.ts blocks', readonlyDecisions['write src/file.ts']);
  check('readonly write report allows', !readonlyDecisions['write report']);
  check('readonly bash rm -rf src/file.ts blocks', readonlyDecisions['bash rm -rf src/file.ts']);
  check('readonly read allows', !readonlyDecisions.read);
  check('readonly grep allows', !readonlyDecisions.grep);
  check('readonly glob allows', !readonlyDecisions.glob);
  check('Windows bash rm blocks under either dialect',
    process.platform !== 'win32' || readonlyDecisions['bash rm -rf src/file.ts']);
  check('Windows bash process substitution blocks under per-call POSIX dialect',
    process.platform !== 'win32' || readonlyDecisions['bash process substitution']);

  fs.writeFileSync(statePath, JSON.stringify({ active: 'thumb' }));
  const writerDecisions = {
    'write src/file.ts': toolCall('write', { path: 'src/file.ts', content: 'x' })?.block === true,
    'write report': toolCall('write', { path: '.righthand/tickets/T70/reports/result.md', content: 'x' })?.block === true,
    'bash rm -rf src/file.ts': toolCall('bash', { command: 'rm -rf src/file.ts' })?.block === true,
    read: toolCall('read', { path: 'src/file.ts' })?.block === true,
    grep: toolCall('grep', { pattern: 'x' })?.block === true,
    glob: toolCall('glob', { pattern: '**/*.ts' })?.block === true,
  };
  for (const [name, blocked] of Object.entries(writerDecisions)) check(`writer ${name} allows`, !blocked);

  fs.writeFileSync(statePath, JSON.stringify({ active: null }));
  check('no active persona allows every tested tool',
    ['write', 'bash', 'read', 'grep', 'glob'].every((toolName) => toolCall(toolName, { path: 'src/file.ts', command: 'rm -rf src/file.ts' })?.block !== true));
  fs.writeFileSync(statePath, JSON.stringify({ active: 'middle' }));
  check('tool_call fails closed when guard evaluation throws',
    toolCall('write', new Proxy({}, { ownKeys() { throw new Error('forced guard failure'); } }))?.block === true);

  const previousPersonaEnv = process.env.RIGHTHAND_PERSONA;
  try {
    fs.writeFileSync(statePath, JSON.stringify({ active: 'middle' }));
    process.env.RIGHTHAND_PERSONA = 'thumb';
    check('env channel overrides the state file persona',
      toolCall('write', { path: 'src/file.ts', content: 'x' })?.block !== true);
    delete process.env.RIGHTHAND_PERSONA;
    check('unset env falls back to the state file readonly persona',
      toolCall('write', { path: 'src/file.ts', content: 'x' })?.block === true);
  } finally {
    if (previousPersonaEnv === undefined) delete process.env.RIGHTHAND_PERSONA;
    else process.env.RIGHTHAND_PERSONA = previousPersonaEnv;
  }

  fs.writeFileSync(statePath, JSON.stringify({ active: 'thumb' }));
  const promptEvent = { systemPromptOptions: { sections: {} } };
  handlers.get('before_agent_start')(promptEvent, ctx);
  check('before_agent_start populates shared persona prompt',
    promptEvent.systemPromptOptions.sections.righthand?.includes('Active RightHand Persona: thumb (Builder) [mode: writer]') === true);
  handlers.get('session_start')({}, ctx);
  check('session_start sets RightHand status', statuses.at(-1)?.key === 'righthand' && statuses.at(-1).value.includes('thumb'));
  handlers.get('session_shutdown')({}, ctx);
  check('session_shutdown clears RightHand status', statuses.at(-1)?.key === 'righthand' && statuses.at(-1).value === undefined);

  const selectItems = [];
  ctx.ui.select = async (title, items) => {
    selectItems.push({ title, items });
    return items.find((item) => item.includes('thumb ('));
  };
  (async () => {
    await command.config.handler('list', ctx);
    check('list UI keeps selection title and deactivate entry',
      selectItems[0]?.title === 'Select RightHand Persona' && selectItems[0].items[0].startsWith('[Deactivate] off'));
    check('list flow activates selection and notifies',
      JSON.parse(fs.readFileSync(statePath, 'utf8')).active === 'thumb' && notifications.at(-1)?.message.includes('Switched to RightHand persona: thumb'));

    await command.config.handler('off', ctx);
    check('off command deactivates and notifies',
      JSON.parse(fs.readFileSync(statePath, 'utf8')).active === null && notifications.at(-1)?.message === 'RightHand persona deactivated');

    const ompConfig = require('../harness/omp/bundle.config.cjs');
    check('generated bundle matches real OMP bundle config', bundle({ ...ompConfig, check: true }).count === 1);
    console.log(`EVIDENCE: ${JSON.stringify({ readonly: readonlyDecisions, writer: writerDecisions }, null, 2)}`);
    if (failed > 0) {
      console.error(`\nOMP validation FAILED with ${failed} errors.`);
      process.exitCode = 1;
    } else {
      console.log('\nALL OMP checks passed!');
    }
  })().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  }).finally(() => {
    process.chdir(previousCwd);
    if (previousHome === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = previousHome;
    if (previousHomePosix === undefined) delete process.env.HOME;
    else process.env.HOME = previousHomePosix;
    if (previousScratchpad === undefined) delete process.env.COMMANDCODE_SCRATCHPAD;
    else process.env.COMMANDCODE_SCRATCHPAD = previousScratchpad;
    fs.rmSync(base, { recursive: true, force: true });
  });
} catch (error) {
  process.chdir(previousCwd);
  if (previousHome === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = previousHome;
  if (previousHomePosix === undefined) delete process.env.HOME;
  else process.env.HOME = previousHomePosix;
  if (previousScratchpad === undefined) delete process.env.COMMANDCODE_SCRATCHPAD;
  else process.env.COMMANDCODE_SCRATCHPAD = previousScratchpad;
  fs.rmSync(base, { recursive: true, force: true });
  throw error;
}
