'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const agyLaunch = require('./launch');

// Antigravity installs plugins by copying a directory into
// ~/.gemini/config/plugins/<name> and tracks enablement through
// `agy plugin enable|disable`. The installed package directory is therefore
// the update source: `agy plugin install <dir>` over the live install root is
// how `righthand update antigravity` refreshes the copy. No marketplace
// registration step is needed (unlike Codex).

const PACKAGE_SPEC = '@agirahman/righthand';
const PLUGIN_NAME = 'righthand';

// The manifest ships inside the package, so its package root (two levels up
// from this file) is the plugin source for local installs. In a source
// checkout this is the checkout itself; in an npm install it is the installed
// package.
function sourceDir() {
  return path.resolve(__dirname, '..', '..');
}

function pluginsRoot(opts) {
  const o = opts || {};
  return path.join(o.home || os.homedir(), '.gemini', 'config', 'plugins');
}

function readInstalledInfo(opts) {
  const root = pluginsRoot(opts);
  const pluginDir = path.join(root, PLUGIN_NAME);
  const manifestDir = path.join(pluginDir, '.antigravity-plugin');
  const plainManifest = path.join(pluginDir, 'plugin.json');
  const candidates = [path.join(manifestDir, 'plugin.json'), plainManifest];
  let version = null;
  let manifestPath = null;
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    manifestPath = candidate;
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8').replace(/^\uFEFF/, ''));
      version = typeof parsed.version === 'string' ? parsed.version : null;
    } catch {
      version = null;
    }
    break;
  }
  const installed = fs.existsSync(manifestDir) || fs.existsSync(plainManifest);
  return { installed, version, pluginDir, manifestPath };
}

function rememberStatus(ctx, status) {
  if (ctx && ctx.cache) ctx.cache.antigravityPlugin = status;
  return status;
}

function currentStatus(ctx) {
  if (ctx && ctx.cache && ctx.cache.antigravityPlugin) return ctx.cache.antigravityPlugin;
  return rememberStatus(ctx, readInstalledInfo());
}

function statusInfo(ctx) {
  const status = currentStatus(ctx);
  if (status.installed) {
    return { mark: '\u2713', text: status.version ? `plugin installed v${status.version}` : 'plugin installed' };
  }
  return { mark: '-', text: 'not set up' };
}

function doctorSetupLines(ctx) {
  const status = currentStatus(ctx);
  const lines = [];
  if (status.installed) {
    lines.push(`  \u2713 antigravity plugin installed${status.version ? ' v' + status.version : ''}`);
  } else {
    lines.push('  \u2717 antigravity plugin not installed - Run: righthand setup antigravity');
  }
  lines.push(`             plugins: ${status.pluginDir}`);
  return { lines, anySetup: status.installed };
}

// Single-step install: copy the source directory in, then enable.
// cmdSetup executes these argvs in order and stops at the first failure.
function setupPlan() {
  return {
    argvs: [
      ['plugin', 'install', sourceDir()],
      ['plugin', 'enable', PLUGIN_NAME],
    ],
  };
}

function updatePlan(ctx) {
  const status = currentStatus(ctx);
  if (!status.installed) {
    return { skip: 'plugin not installed. Run: righthand setup antigravity' };
  }
  // Re-installing over the live copy refreshes every file in place; enable
  // is re-asserted because a refresh must never leave the plugin disabled.
  return {
    argvs: [
      ['plugin', 'install', sourceDir()],
      ['plugin', 'enable', PLUGIN_NAME],
    ],
  };
}

module.exports = {
  key: 'antigravity',
  type: 'plugin',
  aliases: ['agy', 'antigravity-cli'],
  label: 'Antigravity CLI',
  bin: 'agy',
  // Fallback argv only: the live install always goes through setupPlan /
  // updatePlan, which pass the resolved source directory.
  args: ['plugin', 'install', PLUGIN_NAME],
  pathCheck: ['agy'],
  destBase: 'antigravity',
  packageSpec: PACKAGE_SPEC,
  dispatchable: true,
  // Antigravity discovers the bundled skills/ tree from the installed plugin
  // root and injects the active persona into the main session; there is no
  // separate copy target to keep in sync, and no root agents/ tree to expose as
  // subagent definitions.
  skillsBundled: true,
  // Antigravity hook processes are spawned by the host and may not inherit
  // RIGHTHAND_PERSONA, so `righthand launch antigravity <persona>` briefly
  // writes the state file the hooks read, then restores it when agy exits.
  launchWritesState: true,
  buildLaunch: agyLaunch.buildLaunch,
  setupPlan,
  updatePlan,
  statusInfo,
  doctorSetupLines,
  readInstalledInfo,
  strictLabel: 'antigravity plugin',
  strictRequiresParsed: false,
  strictData: function strictData(ctx) {
    ctx = ctx || {};
    const status = currentStatus(ctx);
    const installed = status.installed;
    const version = installed ? status.version : null;
    return { installed, version, expected: ctx.expected };
  },
  PLUGIN_NAME,
  sourceDir,
};
