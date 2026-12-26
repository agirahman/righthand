'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const claudeLaunch = require('./launch');

// Claude Code discovers plugins through marketplaces. RightHand ships its own
// marketplace root (`.claude-plugin/marketplace.json`, name "righthand")
// plus the plugin manifest (`.claude-plugin/plugin.json`), so the installed
// package directory is a valid marketplace source and no external git remote
// is required. `claude plugin install` selects the plugin with
// PLUGIN@MARKETPLACE, and Claude Code records install state in the user-level
// settings (overridable with $CLAUDE_CONFIG_DIR):
//
//   ~/.claude/settings.json
//   { "enabledPlugins": { "righthand@righthand": true } }
//
// with pinned copies under ~/.claude/plugins/cache/<marketplace>/<plugin>/<version>.

const MARKETPLACE_NAME = 'righthand';
const PLUGIN_SELECTOR = 'righthand@righthand';
const PACKAGE_SPEC = '@agirahman/righthand';

// The manifest ships inside the package, so its package root (two levels up
// from this file) is the marketplace source for local installs. In a source
// checkout this is the checkout itself; in an npm install it is the installed
// package. `claude plugin marketplace add <path>` accepts local paths,
// git refs, and owner/repo names.
function marketplaceSource() {
  return path.resolve(__dirname, '..', '..');
}

function claudeHome(opts) {
  const o = opts || {};
  const env = o.env || process.env;
  if (env.CLAUDE_CONFIG_DIR) return path.resolve(env.CLAUDE_CONFIG_DIR);
  return path.join(o.home || os.homedir(), '.claude');
}

const CONFIG_FILE = 'settings.json';

function readClaudePluginConfig(opts) {
  const root = claudeHome(opts);
  const settingsPath = path.join(root, CONFIG_FILE);
  if (!fs.existsSync(settingsPath)) {
    return { configured: false, version: null, settingsPath: null, error: null };
  }
  try {
    const source = fs.readFileSync(settingsPath, 'utf8').replace(/^\uFEFF/, '');
    const settings = JSON.parse(source);
    const configured = Boolean(settings)
      && typeof settings === 'object'
      && settings.enabledPlugins
      && settings.enabledPlugins[PLUGIN_SELECTOR] === true;
    return {
      configured,
      version: configured ? claudeCacheVersion(opts) : null,
      settingsPath,
      error: null,
    };
  } catch (error) {
    return { configured: false, version: null, settingsPath, error: error.message };
  }
}

function rememberStatus(ctx, status) {
  if (ctx && ctx.cache) ctx.cache.claudePlugin = status;
  return status;
}

function currentStatus(ctx) {
  if (ctx && ctx.cache && ctx.cache.claudePlugin) return ctx.cache.claudePlugin;
  return rememberStatus(ctx, readClaudePluginConfig());
}

// Claude Code pins installed plugin copies under
// <claude home>/plugins/cache/<marketplace>/<plugin>/<version>. The cache dir
// name is the only place the installed version is recorded.
function claudeCacheVersion(opts) {
  const root = claudeHome(opts);
  const cacheDir = path.join(root, 'plugins', 'cache', MARKETPLACE_NAME, MARKETPLACE_NAME);
  try {
    const entries = fs.readdirSync(cacheDir);
    return entries[entries.length - 1] || null;
  } catch (error) {
    return null;
  }
}

function statusInfo(ctx) {
  const status = currentStatus(ctx);
  if (status.error) {
    return { mark: '\u2717', text: 'config unreadable' };
  }
  if (status.configured) {
    const version = status.version || claudeCacheVersion(ctx);
    return { mark: '\u2713', text: version ? `plugin installed v${version}` : 'plugin installed' };
  }
  return { mark: '-', text: 'not set up' };
}

function doctorSetupLines(ctx) {
  const status = currentStatus(ctx);
  const lines = [];
  if (status.configured) {
    lines.push(`  \u2713 claude      plugin installed (${PLUGIN_SELECTOR}${status.version ? ' v' + status.version : ''})`);
  } else if (status.error) {
    lines.push(`  \u2717 claude      config unreadable: ${status.settingsPath} (${status.error})`);
  } else {
    lines.push('  \u2717 claude      plugin not installed - Run: righthand setup claude');
  }
  if (status.settingsPath) lines.push(`             config: ${status.settingsPath}`);
  return { lines, anySetup: status.configured };
}

// Multi-step install: register the marketplace, then install the plugin from
// it. cmdSetup executes these argvs in order and stops at the first failure.
function setupPlan() {
  return {
    argvs: [
      ['plugin', 'marketplace', 'add', marketplaceSource()],
      ['plugin', 'install', PLUGIN_SELECTOR],
    ],
  };
}

function updatePlan(ctx) {
  const status = currentStatus(ctx);
  if (status.error) {
    return { skip: `plugin config unreadable: ${status.settingsPath} (${status.error})` };
  }
  if (!status.configured) {
    return { skip: 'plugin not installed. Run: righthand setup claude' };
  }
  // Local marketplaces have no upgrade path (`claude plugin marketplace
  // upgrade` refreshes Git marketplace snapshots only), so the source is
  // removed and re-added in place, then the plugin reinstalled.
  const argvs = [
    ['plugin', 'marketplace', 'remove', MARKETPLACE_NAME],
    ['plugin', 'marketplace', 'add', marketplaceSource()],
    ['plugin', 'install', PLUGIN_SELECTOR],
  ];
  return { argvs };
}

module.exports = {
  key: 'claude',
  type: 'plugin',
  aliases: ['cc', 'claude-code'],
  label: 'Claude Code',
  bin: 'claude',
  args: ['plugin', 'install', PLUGIN_SELECTOR],
  pathCheck: ['claude'],
  destBase: 'claude',
  packageSpec: PACKAGE_SPEC,
  dispatchable: true,
  // Claude Code discovers the bundled skills/ tree from the installed plugin
  // root, so there is no separate copy target to keep in sync.
  skillsBundled: true,
  // Claude Code hook processes do not inherit RIGHTHAND_PERSONA, so
  // `righthand launch claude <persona>` briefly writes the state file the
  // SessionStart hook already reads, then restores it when Claude exits.
  launchWritesState: true,
  buildLaunch: claudeLaunch.buildLaunch,
  setupPlan,
  updatePlan,
  statusInfo,
  doctorSetupLines,
  readPluginConfig: readClaudePluginConfig,
  strictLabel: 'claude plugin',
  strictRequiresParsed: false,
  strictData: function strictData(ctx) {
    ctx = ctx || {};
    const status = currentStatus(ctx);
    const installed = status.configured;
    const version = installed ? (status.version || claudeCacheVersion(ctx)) : null;
    return { installed, version, expected: ctx.expected };
  },
  MARKETPLACE_NAME,
  PLUGIN_SELECTOR,
  marketplaceSource,
};
