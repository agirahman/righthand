'use strict';

const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { isInPath } = require('../lib/path');
const ompLaunch = require('./launch');

const IS_WIN = process.platform === 'win32';
const PACKAGE_NAME = '@agirahman/righthand';

const PROFILE_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const WINDOWS_RESERVED_BASENAME_RE = /^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\..*)?$/i;

// Mirrors OMP's own profile resolution: $OMP_PROFILE wins even when empty,
// legacy $PI_PROFILE is the fallback, and 'default' or an invalid name means
// the default agent tree. PI_CONFIG_DIR is a folder name under the home
// directory, not an absolute base.
function normalizeProfileName(raw) {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed === 'default') return null;
  if (trimmed === '.' || trimmed === '..' || trimmed.endsWith('.')) return null;
  if (!PROFILE_NAME_RE.test(trimmed) || WINDOWS_RESERVED_BASENAME_RE.test(trimmed)) return null;
  return trimmed;
}

function resolvePaths(opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const home = o.home || os.homedir();
  const root = path.join(home, env.PI_CONFIG_DIR || '.omp');
  const rawProfile = env.OMP_PROFILE !== undefined ? env.OMP_PROFILE : env.PI_PROFILE;
  const profile = o.profile !== undefined ? normalizeProfileName(o.profile) : normalizeProfileName(rawProfile);
  const defaultAgentDir = path.join(root, 'agent');
  const agentOverride = env.PI_CODING_AGENT_DIR ? path.resolve(env.PI_CODING_AGENT_DIR) : null;
  const agentDir = profile
    ? path.join(root, 'profiles', profile, 'agent')
    : (agentOverride || defaultAgentDir);
  return {
    home,
    root,
    profile,
    defaultAgentDir,
    agentDir,
    skillsDir: path.join(agentDir, 'skills'),
  };
}

function skillsTarget(opts) {
  opts = opts || {};
  const candidates = [
    opts.dest,
    opts.destination,
    opts.target,
    opts.targetDir,
    opts.destDir,
  ];
  for (const candidate of candidates) {
    if (candidate) return candidate;
  }
  return resolvePaths(opts).skillsDir;
}

// Copy-era installs could live in the default agent tree, a profile's agent
// tree, or a $PI_CODING_AGENT_DIR override. Return every candidate so setup
// retires stale extensions wherever OMP would have loaded them.
function legacyPaths(opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const p = resolvePaths(o);
  const candidates = [
    path.join(p.root, 'agent', 'extensions', 'righthand.ts'),
    path.join(p.agentDir, 'extensions', 'righthand.ts'),
  ];
  if (p.profile) {
    candidates.push(path.join(p.root, 'profiles', p.profile, 'agent', 'extensions', 'righthand.ts'));
  }
  if (env.PI_CODING_AGENT_DIR) {
    candidates.push(path.join(path.resolve(env.PI_CODING_AGENT_DIR), 'extensions', 'righthand.ts'));
  }
  const seen = new Set();
  const out = [];
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    out.push(resolved);
  }
  return out;
}

// OMP records npm plugins it installed with `omp plugin install`; detection
// is the scriptable `--json` listing, never a guess from files on disk.
function detectInstall(ctx) {
  ctx = ctx || {};
  if (!ctx.dc) throw new Error('omp manifest detectInstall requires ctx.dc');
  if (ctx.cache && Object.prototype.hasOwnProperty.call(ctx.cache, 'omp')) return ctx.cache.omp;
  const result = (function () {
    if (!isInPath('omp')) return null;
    const r = IS_WIN
      ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'omp plugin list --json'], { encoding: 'utf8', timeout: 10000, shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawnSync('omp', ['plugin', 'list', '--json'], { encoding: 'utf8', timeout: 10000, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    if (!r || r.error || r.status !== 0) return null;
    return ctx.dc.parseOmpPluginList(r.stdout);
  })();
  if (ctx.cache) ctx.cache.omp = result;
  return result;
}

function statusInfo(ctx) {
  const omp = detectInstall(ctx);
  return {
    mark: omp ? '\u2713' : '-',
    text: omp ? `installed v${omp.version || 'unknown'} via ${omp.source}` : 'not set up',
  };
}

function doctorSetupLines(ctx) {
  ctx = ctx || {};
  const key = module.exports.key;
  const pkg = ctx.pkg || {};
  const omp = detectInstall(ctx);
  const lines = [];
  if (omp) {
    const cmp = omp.version ? ctx.dc.compareVersions(omp.version, pkg.version) : 'unknown';
    const mark = cmp === 'match' ? '\u2713' : (cmp === 'drift' ? '✗' : '-');
    lines.push(`  ${mark} ${key.padEnd(10)} installed v${omp.version || 'unknown'} via ${omp.source}`);
    if (cmp === 'drift') lines.push(`             version drift: ${omp.version} vs ${pkg.version}`);
    if (omp.enabled === false) lines.push(`             \u2717 plugin disabled \u2014 enable with: omp plugin enable ${omp.name}`);
  } else {
    const found = isInPath('omp');
    lines.push(`  \u2717 ${key.padEnd(10)} not installed${found ? ' (omp binary found)' : ''} \u2014 Run: righthand setup ${key}`);
  }
  return { lines, anySetup: !!omp };
}

function updatePlan(ctx) {
  const installed = detectInstall(ctx);
  if (!installed) {
    return { skip: 'plugin not installed. Run: righthand setup omp' };
  }
  // Upgrade by package name: OMP re-fetches the plugin from its recorded
  // source, so the target is the package, not a version pin.
  return { argv: ['plugin', 'upgrade', PACKAGE_NAME] };
}

module.exports = {
  key: 'omp',
  type: 'plugin',
  bin: 'omp',
  args: ['plugin', 'install', PACKAGE_NAME],
  packageSpec: PACKAGE_NAME,
  aliases: [],
  label: 'Oh-My-Pi (OMP)',
  pathCheck: ['omp'],
  destBase: 'omp',
  // Copies from the copy-type era; setup retires them so a native plugin
  // and a stale global extension never load the same RightHand code twice.
  legacyFiles: ['agent/extensions/righthand.ts'],
  dispatchable: true,
  buildLaunch: ompLaunch.buildLaunch,
  skillsTarget: skillsTarget,
  legacyPaths: legacyPaths,
  resolvePaths: resolvePaths,
  detectInstall: detectInstall,
  updatePlan: updatePlan,
  statusInfo: statusInfo,
  doctorSetupLines: doctorSetupLines,
  strictLabel: 'omp plugin',
  strictData: function strictData(ctx) {
    ctx = ctx || {};
    const omp = detectInstall(ctx);
    return { installed: !!omp, version: omp && omp.version, expected: ctx.expected };
  },
};
