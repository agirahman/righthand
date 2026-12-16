'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'righthand-opencode-cli-'));
const cli = path.join(root, 'bin', 'righthand.js');
const fakeBin = path.join(tmp, 'bin');
const configDir = path.join(tmp, 'config');
const logFile = path.join(tmp, 'opencode.log');
const packageSpec = '@agirahman/righthand@latest';

function run(args, env) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: tmp,
    encoding: 'utf8',
    env: env,
    timeout: 60000,
  });
}

try {
  fs.mkdirSync(fakeBin, { recursive: true });
  fs.mkdirSync(configDir, { recursive: true });
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(fakeBin, 'opencode.cmd'),
      '@echo off\r\n>>"%RH_OPENCODE_LOG%" echo %*\r\nexit /b 0\r\n', 'utf8');
  } else {
    const executable = path.join(fakeBin, 'opencode');
    fs.writeFileSync(executable,
      '#!/bin/sh\nprintf "%s\\n" "$*" >> "$RH_OPENCODE_LOG"\n', 'utf8');
    fs.chmodSync(executable, 0o755);
  }

  const separator = process.platform === 'win32' ? ';' : ':';
  const env = {
    ...process.env,
    PATH: fakeBin + separator + (process.env.PATH || ''),
    OPENCODE_CONFIG_DIR: configDir,
    RH_OPENCODE_LOG: logFile,
  };

  // Seed a copy-era install under the config root; setup must retire every
  // legacy entry with a .bak- backup so OpenCode does not load it twice.
  const pluginDir = path.join(configDir, 'plugins');
  fs.mkdirSync(path.join(pluginDir, 'righthand'), { recursive: true });
  fs.writeFileSync(path.join(pluginDir, 'righthand', 'index.mjs'), '// stale legacy copy\n', 'utf8');
  fs.writeFileSync(path.join(pluginDir, 'righthand-server.js'), '// stale legacy server\n', 'utf8');
  fs.writeFileSync(path.join(pluginDir, 'righthand-tui.js'), '// stale legacy tui\n', 'utf8');
  fs.mkdirSync(path.join(pluginDir, 'righthand-profiles'), { recursive: true });
  fs.writeFileSync(path.join(pluginDir, 'righthand-profiles', 'middle.md'), '---\n---\n', 'utf8');

  const setup = run(['setup', 'opencode'], env);
  if (setup.status !== 0) throw new Error('setup failed: ' + setup.stderr + setup.stdout);
  let calls = fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/);
  if (!calls.some((line) => line.includes('plugin add ' + packageSpec))) {
    throw new Error('setup did not invoke native plugin add: ' + calls.join(' | '));
  }
  if (!fs.existsSync(path.join(configDir, 'skills'))) {
    throw new Error('setup did not sync skills to OPENCODE_CONFIG_DIR');
  }
  const legacyNames = ['righthand-server.js', 'righthand-tui.js', 'righthand', 'righthand-profiles'];
  const pluginEntries = fs.readdirSync(pluginDir);
  for (const name of legacyNames) {
    if (fs.existsSync(path.join(pluginDir, name))) {
      throw new Error('setup did not retire legacy OpenCode entry: ' + name);
    }
    if (!pluginEntries.some((entry) => entry.startsWith(name + '.bak-'))) {
      throw new Error('setup did not keep a .bak- backup for legacy OpenCode entry: ' + name);
    }
  }

  const callCount = calls.length;
  const missingUpdate = run(['update', 'opencode'], env);
  if (!missingUpdate.stdout.includes('plugin not configured. Run: righthand setup opencode')) {
    throw new Error('update did not report missing plugin: ' + missingUpdate.stdout);
  }
  calls = fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/);
  if (calls.length !== callCount) throw new Error('update ran while plugin was not configured');

  fs.writeFileSync(path.join(configDir, 'opencode.jsonc'),
    '{\n  "plugin": [\n    "@agirahman/righthand@1.4.2", // pinned by host\n  ],\n}\n', 'utf8');
  const status = run(['status'], env);
  if (status.status !== 0 || !status.stdout.includes('opencode: plugin configured')) {
    throw new Error('status did not detect native config: ' + status.stdout);
  }
  const doctor = run(['doctor'], env);
  if (!doctor.stdout.includes('opencode   plugin configured')) {
    throw new Error('doctor did not report native config: ' + doctor.stdout);
  }
  const update = run(['update', 'opencode'], env);
  if (update.status !== 0 || !update.stdout.includes('✓ updated')) {
    throw new Error('update did not complete successfully: ' + update.stdout);
  }
  calls = fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/);
  if (calls.length !== callCount + 1 || !calls.at(-1).includes('plugin update @agirahman/righthand@1.4.2')) {
    throw new Error('update did not invoke OpenCode with the configured target: ' + calls.join(' | '));
  }

  // Regression: host-pinned targets keep updating. The version slot must
  // accept a bare name, a dist tag, and a full semver string.
  for (const target of [
    '@agirahman/righthand',
    '@agirahman/righthand@latest',
    '@agirahman/righthand@next',
    '@agirahman/righthand@1.4.2-rc.1+build.4',
  ]) {
    fs.rmSync(path.join(configDir, 'opencode.json'), { force: true });
    fs.rmSync(path.join(configDir, 'opencode.jsonc'), { force: true });
    fs.writeFileSync(path.join(configDir, 'opencode.json'),
      JSON.stringify({ plugin: [target] }, null, 2) + '\n', 'utf8');
    const validBefore = calls.length;
    const validUpdate = run(['update', 'opencode'], env);
    if (validUpdate.status !== 0 || !validUpdate.stdout.includes('\u2713 updated')) {
      throw new Error('update failed for valid target ' + target + ': ' + validUpdate.stdout);
    }
    calls = fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/);
    if (calls.length !== validBefore + 1 || !calls.at(-1).includes('plugin update ' + target)) {
      throw new Error('update did not invoke OpenCode for valid target ' + target + ': ' + calls.join(' | '));
    }
  }

  // Regression: a config-derived target carrying shell metacharacters must
  // never reach the OpenCode CLI, which righthand spawns through a shell.
  const sentinel = path.join(tmp, process.platform === 'win32' ? 'sentinel.txt' : 'sentinel');
  const maliciousTarget = process.platform === 'win32'
    ? '@agirahman/righthand@1.4.2 & echo pwned > sentinel.txt'
    : '@agirahman/righthand@1.4.2; touch sentinel';
  fs.rmSync(path.join(configDir, 'opencode.json'), { force: true });
  fs.writeFileSync(path.join(configDir, 'opencode.json'),
    JSON.stringify({ plugin: [maliciousTarget] }, null, 2) + '\n', 'utf8');
  const rejectedBefore = calls.length;
  const rejectedUpdate = run(['update', 'opencode'], env);
  calls = fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/);
  if (calls.length !== rejectedBefore || fs.existsSync(sentinel)) {
    throw new Error('update executed an unsafe configured plugin target');
  }
  if (!rejectedUpdate.stdout.includes('plugin not configured. Run: righthand setup opencode')) {
    throw new Error('update did not report the unsafe target as unconfigured: ' + rejectedUpdate.stdout);
  }

  // Regression: a target ending in a line terminator must not slip past a
  // validator whose end anchor matches before a final newline.
  for (const terminator of ['\n', '\r\n']) {
    fs.writeFileSync(path.join(configDir, 'opencode.json'),
      JSON.stringify({ plugin: ['@agirahman/righthand@latest' + terminator] }, null, 2) + '\n', 'utf8');
    const trailingBefore = calls.length;
    const trailingUpdate = run(['update', 'opencode'], env);
    calls = fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/);
    if (calls.length !== trailingBefore) {
      throw new Error('update executed a configured target with a trailing line terminator');
    }
    if (!trailingUpdate.stdout.includes('plugin not configured. Run: righthand setup opencode')) {
      throw new Error('update did not report the trailing-terminator target as unconfigured: ' + trailingUpdate.stdout);
    }
  }

  const settledCount = calls.length;
  fs.writeFileSync(path.join(configDir, 'opencode.json'), '{ invalid json', 'utf8');
  const unreadableStatus = run(['status'], env);
  if (!unreadableStatus.stdout.includes('opencode: config unreadable')) {
    throw new Error('status hid malformed plugin config: ' + unreadableStatus.stdout);
  }
  const unreadableUpdate = run(['update', 'opencode'], env);
  if (!unreadableUpdate.stdout.includes('plugin config unreadable:')) {
    throw new Error('update hid malformed plugin config: ' + unreadableUpdate.stdout);
  }
  calls = fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/);
  if (calls.length !== settledCount) throw new Error('update invoked OpenCode with unreadable configuration');

  // Regression: OpenCode briefly reports a freshly installed plugin as not
  // configured while its service loads. The CLI update retries that transient
  // error instead of failing the whole righthand update.
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(fakeBin, 'opencode.cmd'),
      '@echo off\r\n' +
      '>>"%RH_OPENCODE_LOG%" echo %*\r\n' +
      'if "%1"=="plugin" if "%2"=="update" (\r\n' +
      '  if not exist "%RH_OPENCODE_FAIL_ONCE%" (\r\n' +
      '    >"%RH_OPENCODE_FAIL_ONCE%" echo failed\r\n' +
      '    echo Error: Plugin is not configured: %3 1>&2\r\n' +
      '    exit /b 1\r\n' +
      '  )\r\n' +
      ')\r\n' +
      'exit /b 0\r\n', 'utf8');
  } else {
    const executable = path.join(fakeBin, 'opencode');
    fs.writeFileSync(executable,
      '#!/bin/sh\n' +
      'printf "%s\\n" "$*" >> "$RH_OPENCODE_LOG"\n' +
      'if [ "$1" = "plugin" ] && [ "$2" = "update" ] && [ ! -f "$RH_OPENCODE_FAIL_ONCE" ]; then\n' +
      '  echo failed > "$RH_OPENCODE_FAIL_ONCE"\n' +
      '  echo "Error: Plugin is not configured: $3" >&2\n' +
      '  exit 1\n' +
      'fi\n' +
      'exit 0\n', 'utf8');
    fs.chmodSync(executable, 0o755);
  }
  fs.writeFileSync(path.join(configDir, 'opencode.json'),
    JSON.stringify({ plugin: [packageSpec] }, null, 2) + '\n', 'utf8');
  fs.writeFileSync(logFile, '', 'utf8');
  const retryEnv = { ...env, RH_OPENCODE_FAIL_ONCE: path.join(tmp, 'opencode-fail-once.flag') };
  const retryUpdate = run(['update', 'opencode'], retryEnv);
  calls = fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/).filter(Boolean);
  const retryCalls = calls.filter((line) => line === 'plugin update ' + packageSpec);
  if (retryUpdate.status !== 0 || !retryUpdate.stdout.includes('\u2713 updated')) {
    throw new Error('update did not recover from a transient OpenCode plugin error: ' + retryUpdate.stdout + retryUpdate.stderr);
  }
  if (retryCalls.length !== 2 || !fs.existsSync(retryEnv.RH_OPENCODE_FAIL_ONCE)) {
    throw new Error('update did not retry the transient OpenCode plugin error exactly once: ' + calls.join(' | '));
  }

  console.log('ALL OpenCode CLI lifecycle checks passed.');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
