'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const codexLaunch = require('./launch');

// Codex discovers plugins through marketplaces. RightHand ships its own
// marketplace root (`.agents/plugins/marketplace.json`, name "righthand")
// plus the plugin manifest (`.codex-plugin/plugin.json`), so the installed
// package directory is a valid marketplace source and no external git remote
// is required. `codex plugin add` selects the plugin with PLUGIN@MARKETPLACE,
// and Codex records install state in $CODEX_HOME/config.toml:
//
//   [marketplaces.righthand]
//   source_type = "local"   ; or "git"
//   source = '<path or git url>'
//
//   [plugins."righthand@righthand"]
//   enabled = true

const MARKETPLACE_NAME = 'righthand';
const PLUGIN_SELECTOR = 'righthand@righthand';
const PACKAGE_SPEC = '@agirahman/righthand';

// The manifest ships inside the package, so its package root (two levels up
// from this file) is the marketplace source for local installs. In a source
// checkout this is the checkout itself; in an npm install it is the installed
// package. The probe (`codex plugin marketplace add <path>`) accepts local
// paths, git refs, and owner/repo names.
function marketplaceSource() {
  return path.resolve(__dirname, '..', '..');
}

function codexHome(opts) {
  const o = opts || {};
  const env = o.env || process.env;
  if (env.CODEX_HOME) return path.resolve(env.CODEX_HOME);
  return path.join(o.home || os.homedir(), '.codex');
}

const CONFIG_FILE = 'config.toml';

function readCodexPluginConfig(opts) {
  const root = codexHome(opts);
  const configPath = path.join(root, CONFIG_FILE);
  if (!fs.existsSync(configPath)) {
    return { configured: false, marketplaceSourceType: null, configPath: null, error: null };
  }
  try {
    const source = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '');
    // Minimal TOML scan: track the current section and remember the two keys
    // RightHand cares about. Values are quoted strings or bare booleans.
    let section = '';
    let pluginEnabled = null;
    let marketplaceSourceType = null;
    for (const rawLine of source.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line === '' || line.startsWith('#')) continue;
      const sectionMatch = /^\[([^\]]+)\]$/.exec(line);
      if (sectionMatch) {
        section = sectionMatch[1].trim();
        continue;
      }
      const kv = /^([A-Za-z0-9_".'\-\[\]]+)\s*=\s*(.+)$/.exec(line);
      if (!kv) continue;
      const key = kv[1].trim();
      const value = kv[2].trim();
      if (section === `marketplaces.${MARKETPLACE_NAME}` && key === 'source_type') {
        marketplaceSourceType = value.replace(/^"(.*)"$/, '$1') || null;
      }
      if (section === `plugins."${PLUGIN_SELECTOR}"` && key === 'enabled') {
        pluginEnabled = value === 'true';
      }
    }
    return {
      configured: pluginEnabled === true,
      marketplaceSourceType,
      configPath,
      error: null,
    };
  } catch (error) {
    return { configured: false, marketplaceSourceType: null, configPath, error: error.message };
  }
}

function rememberStatus(ctx, status) {
  if (ctx && ctx.cache) ctx.cache.codexPlugin = status;
  return status;
}

function currentStatus(ctx) {
  if (ctx && ctx.cache && ctx.cache.codexPlugin) return ctx.cache.codexPlugin;
  return rememberStatus(ctx, readCodexPluginConfig());
}

// Codex pins installed plugin copies under
// $CODEX_HOME/plugins/cache/<marketplace>/<plugin>/<version> (verified with
// Codex 0.174.0: plugins/cache/righthand/righthand/1.5.0). The cache dir
// name is the only place the installed version is recorded.
function codexCacheVersion(opts) {
  const root = codexHome(opts);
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
    const version = codexCacheVersion(ctx);
    return { mark: '\u2713', text: version ? `plugin installed v${version}` : 'plugin installed' };
  }
  return { mark: '-', text: 'not set up' };
}

function doctorSetupLines(ctx) {
  const status = currentStatus(ctx);
  const lines = [];
  if (status.configured) {
    const version = codexCacheVersion(ctx);
    lines.push(`  \u2713 codex      plugin installed (${PLUGIN_SELECTOR}${version ? ' v' + version : ''})`);
  } else if (status.error) {
    lines.push(`  \u2717 codex      config unreadable: ${status.configPath} (${status.error})`);
  } else {
    lines.push('  \u2717 codex      plugin not installed - Run: righthand setup codex');
  }
  if (status.configPath) lines.push(`             config: ${status.configPath}`);
  return { lines, anySetup: status.configured };
}

// Multi-step install: register the marketplace, then add the plugin from it.
// cmdSetup executes these argvs in order and stops at the first failure.
function setupPlan() {
  return {
    argvs: [
      ['plugin', 'marketplace', 'add', marketplaceSource()],
      ['plugin', 'add', PLUGIN_SELECTOR],
    ],
  };
}

function updatePlan(ctx) {
  const status = currentStatus(ctx);
  if (status.error) {
    return { skip: `plugin config unreadable: ${status.configPath} (${status.error})` };
  }
  if (!status.configured) {
    return { skip: 'plugin not installed. Run: righthand setup codex' };
  }
  // Git marketplaces are refreshed with `marketplace upgrade` before the
  // plugin re-add; local marketplaces have no upgrade path, so the source is
  // removed and re-added in place (verified against `codex plugin
  // marketplace --help`: upgrade "Refresh configured Git marketplace
  // snapshots").
  const argvs = [];
  if (status.marketplaceSourceType === 'git') {
    argvs.push(['plugin', 'marketplace', 'upgrade', MARKETPLACE_NAME]);
  } else {
    argvs.push(['plugin', 'marketplace', 'remove', MARKETPLACE_NAME]);
  }
  argvs.push(['plugin', 'marketplace', 'add', marketplaceSource()]);
  argvs.push(['plugin', 'add', PLUGIN_SELECTOR]);
  return { argvs };
}

module.exports = {
  key: 'codex',
  type: 'plugin',
  aliases: ['codex-cli', 'openai-codex'],
  label: 'Codex CLI',
  bin: 'codex',
  args: ['plugin', 'add', PLUGIN_SELECTOR],
  pathCheck: ['codex'],
  destBase: 'codex',
  packageSpec: PACKAGE_SPEC,
  dispatchable: true,
  // Codex discovers the bundled skills/ tree from the installed plugin root
  // (verified: `codex plugin add` copies all 16 skill dirs into the cache),
  // so there is no separate copy target to keep in sync.
  skillsBundled: true,
  // Codex hook processes do not inherit RIGHTHAND_PERSONA (0.174.0 strips
  // custom env), so `righthand launch codex <persona>` briefly writes the
  // state file the hook already reads, then restores it when Codex exits.
  launchWritesState: true,
  buildLaunch: codexLaunch.buildLaunch,
  setupPlan,
  updatePlan,
  statusInfo,
  doctorSetupLines,
  readPluginConfig: readCodexPluginConfig,
  strictLabel: 'codex plugin',
  strictRequiresParsed: false,
  strictData: function strictData(ctx) {
    ctx = ctx || {};
    const status = currentStatus(ctx);
    const installed = status.configured;
    const version = installed ? codexCacheVersion(ctx) : null;
    return { installed, version, expected: ctx.expected };
  },
  MARKETPLACE_NAME,
  PLUGIN_SELECTOR,
  marketplaceSource,
};
