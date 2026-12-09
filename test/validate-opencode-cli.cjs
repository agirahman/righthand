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
  const setup = run(['setup', 'opencode'], env);
  if (setup.status !== 0) throw new Error('setup failed: ' + setup.stderr + setup.stdout);
  let calls = fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/);
  if (!calls.some((line) => line.includes('plugin add ' + packageSpec))) {
    throw new Error('setup did not invoke native plugin add: ' + calls.join(' | '));
  }
  if (!fs.existsSync(path.join(configDir, 'skills'))) {
    throw new Error('setup did not sync skills to OPENCODE_CONFIG_DIR');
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
  if (calls.length !== callCount + 1) throw new Error('update invoked OpenCode with unreadable configuration');

  console.log('ALL OpenCode CLI lifecycle checks passed.');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
