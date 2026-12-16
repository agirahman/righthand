'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const opencodeLaunch = require('./launch');

const PACKAGE_SPEC = '@agirahman/righthand@latest';
const CONFIG_FILES = [
  'opencode.json',
  'opencode.jsonc',
  path.join('.opencode', 'opencode.json'),
  path.join('.opencode', 'opencode.jsonc'),
];

function configRoot(opts) {
  const o = opts || {};
  if (o.configDir) return path.resolve(o.configDir);
  const env = o.env || process.env;
  if (env.OPENCODE_CONFIG_DIR) return path.resolve(env.OPENCODE_CONFIG_DIR);
  if (env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME)) {
    return path.join(env.XDG_CONFIG_HOME, 'opencode');
  }
  return path.join(o.home || os.homedir(), '.config', 'opencode');
}

function skillsTarget(opts) {
  const o = opts || {};
  const candidates = [o.dest, o.destination, o.target, o.targetDir, o.destDir];
  for (const candidate of candidates) {
    if (candidate) return candidate;
  }
  return path.join(configRoot(o), 'skills');
}

function stripJsoncComments(source) {
  let output = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    const next = source[i + 1];
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      output += char;
    } else if (char === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n' && source[i] !== '\r') i++;
      output += source[i] || '';
    } else if (char === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n' || source[i] === '\r') output += source[i];
        i++;
      }
      i++;
    } else {
      output += char;
    }
  }
  return output;
}

function removeTrailingCommas(source) {
  let output = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      output += char;
    } else if (char === ',') {
      let next = i + 1;
      while (next < source.length && /\s/.test(source[next])) next++;
      if (source[next] !== '}' && source[next] !== ']') output += char;
    } else {
      output += char;
    }
  }
  return output;
}

function readPluginConfig(opts) {
  const root = configRoot(opts);
  const configPath = CONFIG_FILES.map((file) => path.join(root, file)).find((file) => fs.existsSync(file));
  if (!configPath) return { configured: false, packageTarget: null, configPath: null, error: null };
  try {
    const source = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '');
    const config = JSON.parse(removeTrailingCommas(stripJsoncComments(source)));
    // OpenCode v1 records plugin entries under `plugin` (string array); the
    // v2 schema renames the key to `plugins` and lets entries be objects
    // ({ package, options }). Read whichever key the config declares and
    // accept both entry shapes so detection survives a host upgrade.
    let entries = [];
    if (config && Array.isArray(config.plugins)) entries = config.plugins;
    else if (config && Array.isArray(config.plugin)) entries = config.plugin;
    // Config-derived targets reach the OpenCode CLI through a shell spawn, so
    // the version slot is an allowlist of npm dist-tag/semver characters:
    // no shell metacharacters, no whitespace. (?![\s\S]) requires the
    // absolute end of the string, so a valid prefix cannot hide trailing text.
    const TARGET_RE = /^@agirahman\/righthand(?:@[0-9A-Za-z._+-]+)?(?![\s\S])/;
    const packageTarget = entries.map((entry) => {
      if (typeof entry === 'string') return TARGET_RE.test(entry) ? entry : null;
      if (entry && typeof entry.package === 'string' && TARGET_RE.test(entry.package)) return entry.package;
      return null;
    }).find((target) => target !== null) || null;
    return { configured: packageTarget !== null, packageTarget, configPath, error: null };
  } catch (error) {
    return { configured: false, configPath, error: error.message };
  }
}

function rememberStatus(ctx, status) {
  if (ctx && ctx.cache) ctx.cache.opencodePlugin = status;
  return status;
}

function currentStatus(ctx) {
  if (ctx && ctx.cache && ctx.cache.opencodePlugin) return ctx.cache.opencodePlugin;
  return rememberStatus(ctx, readPluginConfig());
}

function statusInfo(ctx) {
  const status = currentStatus(ctx);
  let mark;
  let text;
  if (status.error) {
    mark = '\u2717';
    text = 'config unreadable';
  } else if (status.configured) {
    mark = '\u2713';
    text = 'plugin configured';
  } else {
    mark = '-';
    text = 'not set up';
  }
  return { mark, text };
}

function doctorSetupLines(ctx) {
  const status = currentStatus(ctx);
  const lines = [];
  if (status.configured) {
    lines.push(`  \u2713 opencode   plugin configured (${status.packageTarget})`);
  } else if (status.error) {
    lines.push(`  \u2717 opencode   config unreadable: ${status.configPath} (${status.error})`);
  } else {
    lines.push('  \u2717 opencode   plugin not configured - Run: righthand setup opencode');
  }
  if (status.configPath) lines.push(`             config: ${status.configPath}`);
  return { lines, anySetup: status.configured };
}

function updatePlan(ctx) {
  const status = currentStatus(ctx);
  if (status.error) {
    return { skip: `plugin config unreadable: ${status.configPath} (${status.error})` };
  }
  if (!status.configured) {
    return { skip: 'plugin not configured. Run: righthand setup opencode' };
  }
  // Update the target actually recorded in OpenCode config, not the install
  // spec: the host may pin a version (`@agirahman/righthand@1.4.2`).
  // A freshly installed plugin is not registered until the OpenCode service
  // finishes loading it, so the CLI can briefly report it as unconfigured.
  return {
    argv: ['plugin', 'update', status.packageTarget || PACKAGE_SPEC],
    retryOn: 'Plugin is not configured',
  };
}

const LEGACY_FILES = [
  'plugins/righthand-server.js',
  'plugins/righthand-tui.js',
  'plugins/righthand',
  'plugins/righthand-profiles',
];

module.exports = {
  key: 'opencode',
  type: 'plugin',
  aliases: [],
  label: 'OpenCode',
  bin: 'opencode',
  args: ['plugin', 'add', PACKAGE_SPEC],
  pathCheck: ['opencode'],
  destBase: 'opencode',
  legacyFiles: LEGACY_FILES,
  packageSpec: PACKAGE_SPEC,
  dispatchable: true,
  buildLaunch: opencodeLaunch.buildLaunch,
  skillsTarget: skillsTarget,
  updatePlan: updatePlan,
  statusInfo: statusInfo,
  doctorSetupLines: doctorSetupLines,
  readPluginConfig: readPluginConfig,
};