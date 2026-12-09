'use strict';

const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { isInPath } = require('../lib/path');
const ompLaunch = require('./launch');

const IS_WIN = process.platform === 'win32';
const PACKAGE_NAME = '@agirahman/righthand';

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
  // OMP keeps its tree under $PI_CONFIG_DIR when that override is set,
  // otherwise ~/.omp; both match where resolveDestBase() places files.
  const base = process.env.PI_CONFIG_DIR || path.join(opts.home || os.homedir(), '.omp');
  return path.join(base, 'agent', 'skills');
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
