'use strict';

// Native install/update lifecycle for the copy-free harnesses, driven
// through fake CLIs so no test touches a real harness installation.
// OpenCode v1-era config (`plugin` key, pinned target) is covered by
// validate-opencode-cli.cjs; this file pins the remaining facets:
// Command Code and Pi setup/update argv, uninstalled skip behavior,
// OpenCode v2 config shapes, and the bare-update no-mutation contract.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const cli = path.join(root, 'bin', 'righthand.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'righthand-native-cli-'));
const fakeBin = path.join(tmp, 'bin');
const home = path.join(tmp, 'home');
const ompConfigDir = path.join(home, 'omp-config');
const opencodeConfigDir = path.join(tmp, 'opencode-config');
const pkgDir = path.join(tmp, 'pi-package');
const logFile = path.join(tmp, 'cli.log');
const cmdcListFixture = path.join(tmp, 'cmdc-list.txt');
const piListFixture = path.join(tmp, 'pi-list.txt');

const separator = process.platform === 'win32' ? ';' : ':';
const env = {
  ...process.env,
  PATH: fakeBin + separator + (process.env.PATH || ''),
  USERPROFILE: home,
  HOME: home,
  // OMP interprets PI_CONFIG_DIR as a folder name under the home directory.
  PI_CONFIG_DIR: path.basename(ompConfigDir),
  OPENCODE_CONFIG_DIR: opencodeConfigDir,
  RH_NATIVE_LOG: logFile,
  RH_CMDC_LIST: cmdcListFixture,
  RH_PI_LIST: piListFixture,
};
if (process.platform === 'win32') delete env.HOME;
if (process.platform !== 'win32') delete env.USERPROFILE;

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: tmp,
    encoding: 'utf8',
    env,
    timeout: 60000,
  });
}

function writeFake(name, dispatchLines) {
  if (process.platform === 'win32') {
    fs.writeFileSync(
      path.join(fakeBin, name + '.cmd'),
      '@echo off\r\n>>"%RH_NATIVE_LOG%" echo %*\r\n' + dispatchLines + '\r\nexit /b 0\r\n',
      'utf8'
    );
  } else {
    const executable = path.join(fakeBin, name);
    fs.writeFileSync(
      executable,
      '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$RH_NATIVE_LOG"\n' + dispatchLines + '\nexit 0\n',
      'utf8'
    );
    fs.chmodSync(executable, 0o755);
  }
}

try {
  fs.mkdirSync(fakeBin, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(pkgDir, { recursive: true });
  fs.mkdirSync(opencodeConfigDir, { recursive: true });
  fs.writeFileSync(
    path.join(pkgDir, 'package.json'),
    JSON.stringify({ name: '@agirahman/righthand', version: '1.4.2' }),
    'utf8'
  );

  const cmdcDispatch =
    'if [ "$1" = "mods" ] && [ "$2" = "list" ]; then\n' +
    '  [ -f "$RH_CMDC_LIST" ] && cat "$RH_CMDC_LIST"\n' +
    'fi\n';
  writeFake('cmdc', process.platform === 'win32'
    ? 'if "%~1"=="mods" if "%~2"=="list" (if exist "%RH_CMDC_LIST%" type "%RH_CMDC_LIST%")\n'
    : cmdcDispatch);
  // POSIX setup and update spawn CMDC_BIN (`cmd`), while listInstalled()
  // probes `cmdc`; both names must point at the fake CLI.
  if (process.platform !== 'win32') writeFake('cmd', cmdcDispatch);

  const piDispatch =
    'if [ "$1" = "list" ]; then\n' +
    '  [ -f "$RH_PI_LIST" ] && cat "$RH_PI_LIST"\n' +
    'fi\n';
  writeFake('pi', process.platform === 'win32'
    ? 'if "%~1"=="list" (if exist "%RH_PI_LIST%" type "%RH_PI_LIST%")\n'
    : piDispatch);
  writeFake('omp', '');
  writeFake('opencode', '');
  writeFake('codex', '');
  writeFake('claude', '');

  const invocations = () => fs.existsSync(logFile)
    ? fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/).filter((line) => line !== '')
    : [];
  const callsSince = (mark) => {
    const lines = invocations();
    const at = lines.indexOf(mark);
    if (at === -1) throw new Error('mark not found in log: ' + mark);
    return lines.slice(at + 1);
  };

  // ---------------------------------------------------------------------
  // Command Code: native setup argv, update gated on a strict mods list.
  // ---------------------------------------------------------------------
  const cmdcList = () => [
    'Mods (1)',
    '  righthand  v1.4.2  \u00b7 user \u00b7 from npm:@agirahman/righthand',
  ].join('\n') + '\n';
  const piList = () => [
    'User packages:',
    '  npm:@agirahman/righthand v1.4.2',
    '    ' + pkgDir,
  ].join('\n') + '\n';

  const cmdcSetup = run(['setup', 'cmdc']);
  if (cmdcSetup.status !== 0) throw new Error('cmdc setup failed: ' + cmdcSetup.stdout + cmdcSetup.stderr);
  // The fake log has no per-phase marks; phase scoping below relies on
  // exact argv lines plus callsSince() marks that exist in the log.
  if (!invocations().some((line) => line === 'mods add -g @agirahman/righthand')) {
    throw new Error('cmdc setup did not invoke the native mod installer: ' + invocations().join(' | '));
  }
  if (!fs.existsSync(path.join(home, '.commandcode', 'skills'))) {
    throw new Error('cmdc setup did not sync skills under the overridden home');
  }

  fs.writeFileSync(cmdcListFixture, 'Mods (0)\n', 'utf8');
  const cmdcMissing = run(['update', 'cmdc']);
  if (cmdcMissing.status !== 0 || !cmdcMissing.stdout.includes('mod not installed. Run: righthand setup cmdc')) {
    throw new Error('cmdc update did not skip an uninstalled mod: ' + cmdcMissing.stdout);
  }
  if (callsSince('mods list').some((line) => line.includes('mods update'))) {
    throw new Error('cmdc update ran while the mod was not installed');
  }

  fs.writeFileSync(cmdcListFixture, cmdcList(), 'utf8');
  const cmdcUpdate = run(['update', 'cmdc']);
  if (cmdcUpdate.status !== 0 || !cmdcUpdate.stdout.includes('\u2713 updated')) {
    throw new Error('cmdc update did not complete: ' + cmdcUpdate.stdout);
  }
  const cmdcUpdates = callsSince('mods list').filter((line) => line === 'mods update');
  if (cmdcUpdates.length !== 1) {
    throw new Error('cmdc update must refresh every configured mod exactly once: ' + cmdcUpdates.join(' | '));
  }

  // ---------------------------------------------------------------------
  // Pi: native install argv, update gated on `pi list` + package.json.
  // ---------------------------------------------------------------------
  const piSetup = run(['setup', 'pi']);
  if (piSetup.status !== 0) throw new Error('pi setup failed: ' + piSetup.stdout + piSetup.stderr);
  if (!invocations().some((line) => line === 'install npm:@agirahman/righthand')) {
    throw new Error('pi setup did not invoke the native installer: ' + invocations().join(' | '));
  }

  const piMissing = run(['update', 'pi']);
  if (piMissing.status !== 0 || !piMissing.stdout.includes('package not installed. Run: righthand setup pi')) {
    throw new Error('pi update did not skip an uninstalled package: ' + piMissing.stdout);
  }
  if (callsSince('list').some((line) => line.includes('update'))) {
    throw new Error('pi update ran while the package was not installed');
  }

  fs.writeFileSync(piListFixture, piList(), 'utf8');
  const piUpdate = run(['update', 'pi']);
  if (piUpdate.status !== 0 || !piUpdate.stdout.includes('\u2713 updated')) {
    throw new Error('pi update did not complete: ' + piUpdate.stdout);
  }
  const piUpdates = callsSince('list').filter((line) => line === 'update npm:@agirahman/righthand');
  if (piUpdates.length !== 1) {
    throw new Error('pi update must run exactly once for the configured package: ' + piUpdates.join(' | '));
  }

  // ---------------------------------------------------------------------
  // OpenCode v2 config shapes: plural `plugins` key, object and string
  // entries. The update argv is the target actually recorded in config.
  // ---------------------------------------------------------------------
  const opencodeV2 = JSON.stringify({
    $schema: 'https://opencode.ai/config.json',
    plugins: [{ package: '@agirahman/righthand@2.0.0', options: { agent: 'righthand' } }],
  });
  fs.writeFileSync(path.join(opencodeConfigDir, 'opencode.json'), opencodeV2, 'utf8');
  const v2Status = run(['status']);
  if (!v2Status.stdout.includes('opencode: plugin configured')) {
    throw new Error('status did not detect the v2 plugins key: ' + v2Status.stdout);
  }
  const v2Update = run(['update', 'opencode']);
  if (v2Update.status !== 0 || !v2Update.stdout.includes('\u2713 updated')) {
    throw new Error('opencode v2 update did not complete: ' + v2Update.stdout);
  }
  const v2Calls = invocations().filter((line) => line === 'plugin update @agirahman/righthand@2.0.0');
  if (v2Calls.length !== 1) {
    throw new Error('opencode update must use the recorded object-entry target: ' + v2Calls.join(' | '));
  }

  fs.writeFileSync(
    path.join(opencodeConfigDir, 'opencode.json'),
    JSON.stringify({ plugins: ['@agirahman/righthand'] }),
    'utf8'
  );
  const v2Bare = run(['update', 'opencode']);
  if (v2Bare.status !== 0 || !v2Bare.stdout.includes('\u2713 updated')) {
    throw new Error('opencode bare-string update did not complete: ' + v2Bare.stdout);
  }
  const v2BareCalls = invocations().filter((line) => line === 'plugin update @agirahman/righthand');
  if (v2BareCalls.length !== 1) {
    throw new Error('opencode update must use the bare string target: ' + v2BareCalls.join(' | '));
  }

  // ---------------------------------------------------------------------
  // Codex: skip gate without config, two-argv marketplace + plugin
  // install, TOML config detection, and update argv order.
  // ---------------------------------------------------------------------
  const codexConfigDir = path.join(tmp, 'codex-home');
  fs.mkdirSync(codexConfigDir, { recursive: true });
  env.CODEX_HOME = codexConfigDir;
  // The marketplace source is the package root the manifest ships inside of,
  // not the test's temp dir: `codex plugin marketplace add <repoRoot>`.
  const mktSource = path.join(root, 'harness', 'codex', '..', '..');
  const codexConfigured = () =>
    '[marketplaces.righthand]\n' +
    'source_type = "local"\n' +
    "source = '" + mktSource + "'\n\n" +
    '[plugins."righthand@righthand"]\n' +
    'enabled = true\n';
  const pluginAddCalls = () => invocations().filter((line) => line === 'plugin add righthand@righthand');

  const codexMissing = run(['update', 'codex']);
  if (codexMissing.status !== 0 || !codexMissing.stdout.includes('plugin not installed. Run: righthand setup codex')) {
    throw new Error('codex update did not skip an unconfigured plugin: ' + codexMissing.stdout);
  }
  const codexArgv = (line) =>
    line === `plugin marketplace add ${mktSource}` || line === 'plugin add righthand@righthand';
  if (invocations().some(codexArgv)) {
    throw new Error('codex update ran while the plugin was not configured: ' + invocations().join(' | '));
  }

  const codexSetup = run(['setup', 'codex']);
  if (codexSetup.status !== 0) throw new Error('codex setup failed: ' + codexSetup.stdout + codexSetup.stderr);
  if (!invocations().some((line) => line === `plugin marketplace add ${mktSource}`)) {
    throw new Error('codex setup did not register the local marketplace: ' + invocations().join(' | '));
  }
  if (pluginAddCalls().length !== 1) {
    throw new Error('codex setup did not add the plugin exactly once: ' + invocations().join(' | '));
  }
  if (!codexSetup.stdout.includes('\u2713 installed via codex')) {
    throw new Error('codex setup did not report the native install: ' + codexSetup.stdout);
  }

  fs.writeFileSync(path.join(codexConfigDir, 'config.toml'), codexConfigured(), 'utf8');
  const codexStatus = run(['status']);
  if (!codexStatus.stdout.includes('codex: plugin installed')) {
    throw new Error('status did not detect the codex plugin from config: ' + codexStatus.stdout);
  }
  const codexDoctor = run(['doctor']);
  if (!codexDoctor.stdout.includes('codex      plugin installed')) {
    throw new Error('doctor did not list the codex plugin setup: ' + codexDoctor.stdout);
  }

  const codexUpdate = run(['update', 'codex']);
  if (codexUpdate.status !== 0 || !codexUpdate.stdout.includes('\u2713 updated')) {
    throw new Error('codex update did not complete: ' + codexUpdate.stdout);
  }
  const sinceMarketplace = callsSince(`plugin marketplace add ${mktSource}`);
  if (sinceMarketplace.some((line) => line === 'plugin marketplace upgrade righthand')) {
    throw new Error('codex update upgraded a local marketplace: ' + sinceMarketplace.join(' | '));
  }
  if (pluginAddCalls().length !== 2) {
    throw new Error('codex update must re-add the plugin exactly once: ' + invocations().join(' | '));
  }

  // ---------------------------------------------------------------------
  // Claude Code: skip gate without settings, two-argv marketplace +
  // plugin install, settings.json detection, and update argv order.
  // ---------------------------------------------------------------------
  const claudeConfigDir = path.join(tmp, 'claude-home');
  fs.mkdirSync(claudeConfigDir, { recursive: true });
  env.CLAUDE_CONFIG_DIR = claudeConfigDir;
  const claudeConfigured = () => JSON.stringify({ enabledPlugins: { 'righthand@righthand': true } });
  const claudeInstallCalls = () => invocations().filter((line) => line === 'plugin install righthand@righthand');
  const marketAddCalls = () => invocations().filter((line) => line === `plugin marketplace add ${mktSource}`);

  const beforeMissing = invocations().length;
  const claudeMissing = run(['update', 'claude']);
  if (claudeMissing.status !== 0 || !claudeMissing.stdout.includes('plugin not installed. Run: righthand setup claude')) {
    throw new Error('claude update did not skip an unconfigured plugin: ' + claudeMissing.stdout);
  }
  if (invocations().length !== beforeMissing) {
    throw new Error('claude update ran while the plugin was not configured: ' + invocations().slice(beforeMissing).join(' | '));
  }

  const marketAddsBefore = marketAddCalls().length;
  const claudeSetup = run(['setup', 'claude']);
  if (claudeSetup.status !== 0) throw new Error('claude setup failed: ' + claudeSetup.stdout + claudeSetup.stderr);
  if (marketAddCalls().length !== marketAddsBefore + 1) {
    throw new Error('claude setup did not register the local marketplace: ' + invocations().join(' | '));
  }
  if (claudeInstallCalls().length !== 1) {
    throw new Error('claude setup did not install the plugin exactly once: ' + invocations().join(' | '));
  }
  if (!claudeSetup.stdout.includes('\u2713 installed via claude')) {
    throw new Error('claude setup did not report the native install: ' + claudeSetup.stdout);
  }

  fs.writeFileSync(path.join(claudeConfigDir, 'settings.json'), claudeConfigured(), 'utf8');
  const claudeStatus = run(['status']);
  if (!claudeStatus.stdout.includes('claude: plugin installed')) {
    throw new Error('status did not detect the claude plugin from settings: ' + claudeStatus.stdout);
  }
  const claudeDoctor = run(['doctor']);
  if (!claudeDoctor.stdout.includes('claude      plugin installed')) {
    throw new Error('doctor did not list the claude plugin setup: ' + claudeDoctor.stdout);
  }

  const marketRemovesBefore = invocations().filter((line) => line === 'plugin marketplace remove righthand').length;
  const claudeUpdate = run(['update', 'claude']);
  if (claudeUpdate.status !== 0 || !claudeUpdate.stdout.includes('\u2713 updated')) {
    throw new Error('claude update did not complete: ' + claudeUpdate.stdout);
  }
  if (invocations().some((line) => line === 'plugin marketplace upgrade righthand')) {
    throw new Error('claude update upgraded a local marketplace: ' + invocations().join(' | '));
  }
  if (invocations().filter((line) => line === 'plugin marketplace remove righthand').length !== marketRemovesBefore + 1) {
    throw new Error('claude update did not refresh the local marketplace in place: ' + invocations().join(' | '));
  }
  if (claudeInstallCalls().length !== 2) {
    throw new Error('claude update did not reinstall the plugin exactly once: ' + invocations().join(' | '));
  }

  // ---------------------------------------------------------------------
  // Bare `righthand update`: copy re-sync scope only. No native package
  // update command may run for harnesses the user did not name. The
  // fixtures below leave every native harness installed/configured so any
  // stray native update attempt would show up in the fake-CLI log.
  // ---------------------------------------------------------------------
  fs.writeFileSync(cmdcListFixture, [
    'Mods (1)',
    '  righthand  v1.4.2  \u00b7 user \u00b7 from npm:@agirahman/righthand',
  ].join('\n') + '\n', 'utf8');
  fs.writeFileSync(piListFixture, [
    'User packages:',
    '  npm:@agirahman/righthand v1.4.2',
    '    ' + pkgDir,
  ].join('\n') + '\n', 'utf8');
  fs.writeFileSync(path.join(opencodeConfigDir, 'opencode.json'), opencodeV2, 'utf8');
  fs.writeFileSync(path.join(codexConfigDir, 'config.toml'), codexConfigured(), 'utf8');
  fs.mkdirSync(path.join(ompConfigDir, 'agent', 'skills'), { recursive: true });
  fs.writeFileSync(path.join(ompConfigDir, 'agent', 'skills', 'keep.txt'), 'keep', 'utf8');
  const totalBefore = invocations().length;
  const bare = run(['update']);
  if (bare.status !== 0) throw new Error('bare update exited ' + bare.status + ': ' + bare.stdout);
  if (!bare.stdout.includes('No copy harness files to re-sync')) {
    throw new Error('bare update lost its copy re-sync contract: ' + bare.stdout);
  }
  if (invocations().length !== totalBefore) {
    throw new Error('bare update invoked harness CLIs: ' + invocations().slice(totalBefore).join(' | '));
  }

  // ---------------------------------------------------------------------
  // `update all` mirrors setup: it explicitly updates every native harness
  // (gated by each manifest's updatePlan) and re-syncs any copy harness.
  // ---------------------------------------------------------------------
  const allBefore = invocations().length;
  const all = run(['update', 'all']);
  if (all.status !== 0) throw new Error('update all exited ' + all.status + ': ' + all.stdout);
  const sinceAll = invocations().slice(allBefore);
  const exactlyOnce = (argv) => sinceAll.filter((line) => line === argv).length === 1;
  if (!exactlyOnce('mods update')) {
    throw new Error('update all did not refresh cmdc mods exactly once: ' + sinceAll.join(' | '));
  }
  if (!exactlyOnce('update npm:@agirahman/righthand')) {
    throw new Error('update all did not update the pi package exactly once: ' + sinceAll.join(' | '));
  }
  if (!exactlyOnce('plugin update @agirahman/righthand@2.0.0')) {
    throw new Error('update all did not use the recorded opencode target: ' + sinceAll.join(' | '));
  }
  if (sinceAll.filter((line) => line === `plugin marketplace add ${mktSource}`).length !== 2) {
    throw new Error('update all did not re-register the codex and claude local marketplaces exactly once each: ' + sinceAll.join(' | '));
  }
  if (!exactlyOnce('plugin add righthand@righthand')) {
    throw new Error('update all did not re-add the codex plugin exactly once: ' + sinceAll.join(' | '));
  }
  if (sinceAll.filter((line) => line === 'plugin marketplace remove righthand').length !== 2) {
    throw new Error('update all did not refresh the codex and claude local marketplaces in place exactly once each: ' + sinceAll.join(' | '));
  }
  if (!exactlyOnce('plugin install righthand@righthand')) {
    throw new Error('update all did not reinstall the claude plugin exactly once: ' + sinceAll.join(' | '));
  }
  if (!all.stdout.includes('plugin not installed. Run: righthand setup omp')) {
    throw new Error('update all did not skip the undetected omp plugin: ' + all.stdout);
  }
  if (sinceAll.some((line) => line === 'plugin upgrade @agirahman/righthand')) {
    throw new Error('update all upgraded omp without detection: ' + sinceAll.join(' | '));
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('ALL native CLI lifecycle checks passed.');
