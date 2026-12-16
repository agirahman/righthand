'use strict';

const fs = require('fs');
const path = require('path');

const pc = require('./persona-config');

const profilesDir = path.resolve(__dirname, '..', 'profiles');

function listProfileNames() {
  try {
    if (!fs.existsSync(profilesDir)) return [];
    return fs.readdirSync(profilesDir)
      .filter((f) => f.endsWith('.md'))
      .map((f) => f.slice(0, -3));
  } catch (e) {
    return [];
  }
}

function checkPersonaConfig(cwd) {
  const p = pc.configPath(cwd);
  const base = {
    status: 'missing',
    path: p,
    entries: 0,
    unknownPersonas: [],
    unsupportedHarnesses: [],
  };

  if (!fs.existsSync(p)) {
    return base;
  }

  let data;
  try {
    data = pc.readConfig(cwd);
  } catch (e) {
    if (e instanceof pc.ConfigError) {
      return Object.assign({}, base, { status: 'error', message: e.message });
    }
    throw e;
  }

  const personas = (data && data.personas) || {};
  const entries = Object.keys(personas).length;
  const known = new Set(listProfileNames());
  const unknownPersonas = Object.keys(personas).filter((name) => !known.has(name));

  const unsupportedHarnesses = [];
  for (const [name, entry] of Object.entries(personas)) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry) &&
        typeof entry.harness === 'string' && entry.harness.trim() !== '' &&
        !pc.SUPPORTED_DISPATCH_HARNESSES.includes(entry.harness)) {
      unsupportedHarnesses.push({ persona: name, harness: entry.harness });
    }
  }

  return {
    status: 'ok',
    path: p,
    entries: entries,
    unknownPersonas: unknownPersonas,
    unsupportedHarnesses: unsupportedHarnesses,
  };
}

function parseModsList(output) {
  const text = String(output == null ? '' : output);
  const lines = text.split(/\r?\n/);
  // Find lines referencing righthand
  const relevant = lines.filter((l) => /righthand/i.test(l));
  const installed = relevant.length > 0;

  let version = null;
  const searchLines = relevant.length > 0 ? relevant : lines;
  for (const line of searchLines) {
    const m = line.match(/v?(\d+\.\d+\.\d+(?:-[\w.]+)?)/);
    if (m) {
      version = m[1];
      break;
    }
  }
  // If no version found in relevant lines but installed, try whole output
  if (installed && version === null) {
    const m = text.match(/righthand[^\n]*?v?(\d+\.\d+\.\d+(?:-[\w.]+)?)/i);
    if (m) version = m[1];
  }

  return { installed: installed, version: version };
}

function parsePiList(output) {
  const text = String(output == null ? '' : output);
  const lines = text.split(/\r?\n/);
  const packages = [];
  for (let i = 0; i < lines.length; i++) {
    const idMatch = lines[i].match(/^\s+(npm:\S+)(?:\s+v?(\d+\.\d+\.\d+(?:-[\w.]+)?))?\s*$/i);
    if (!idMatch) continue;
    const packageMatch = idMatch[1].match(/^npm:(@agirahman\/righthand)(?:@v?(\d+\.\d+\.\d+(?:-[\w.]+)?))?$/i);
    if (!packageMatch) continue;
    const installPath = (lines[i + 1] || '').trim();
    packages.push({
      id: `npm:${packageMatch[1]}`,
      version: idMatch[2] || packageMatch[2] || null,
      path: installPath || null,
    });
  }
  return packages;
}

function parseOmpPluginList(output) {
  // `omp plugin list --json` prints { npm: [...], marketplace: [...] }.
  // Anything unparseable means "not detected", never "installed".
  const text = String(output == null ? '' : output).trim();
  if (text === '') return null;
  let parsed;
  try { parsed = JSON.parse(text); } catch { return null; }
  return npmOmpPlugin(parsed) || marketplaceOmpPlugin(parsed);
}

// `@agirahman/righthand` installed the npm way: `omp plugin install <pkg>`.
function npmOmpPlugin(parsed) {
  const npm = Array.isArray(parsed.npm) ? parsed.npm : [];
  const entry = npm.find((p) => p && p.name === '@agirahman/righthand');
  if (!entry) return null;
  return {
    name: entry.name,
    version: typeof entry.version === 'string' ? entry.version : null,
    enabled: entry.enabled !== false,
    source: 'npm',
  };
}

// Legacy plugin-door install: marketplace id `righthand@<marketplace>`.
function marketplaceOmpPlugin(parsed) {
  const marketplace = Array.isArray(parsed.marketplace) ? parsed.marketplace : [];
  const entry = marketplace.find((p) => p && p.id && p.id.slice(0, p.id.lastIndexOf('@')) === 'righthand');
  if (!entry) return null;
  const first = Array.isArray(entry.entries) ? entry.entries[0] : null;
  return {
    name: entry.id,
    version: first && typeof first.version === 'string' ? first.version : null,
    enabled: entry.disabled !== true,
    source: 'marketplace',
  };
}

function parseVersion(v) {
  if (typeof v !== 'string') return null;
  const m = v.trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function compareVersions(installed, expected) {
  const a = parseVersion(installed);
  const b = parseVersion(expected);
  if (!a || !b) return 'unknown';
  if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) return 'match';
  return 'drift';
}

function versionDrift(entry, label, requiresParsed) {
  if (!entry.version || !entry.expected) return [];
  if (!entry.installed) return [];
  if (requiresParsed && !entry.parsed) return [];
  if (compareVersions(entry.version, entry.expected) !== 'drift') return [];
  return [`${label} version drift: ${entry.version} vs ${entry.expected}`];
}

function collectStrictFailures(input) {
  input = input || {};
  const failures = [];
  const pc = input.personaConfig || {};
  if (pc.status === 'error') {
    failures.push(pc.message || 'persona config error');
  }
  // unsupported harness detection: if pc has unsupportedHarnesses
  if (Array.isArray(pc.unsupportedHarnesses) && pc.unsupportedHarnesses.length > 0) {
    for (const h of pc.unsupportedHarnesses) {
      failures.push(`unsupported harness: ${h.persona} ${h.harness}`);
    }
  }
  const skills = input.skills || {};
  const missing = Array.isArray(skills.missingOrStale) ? skills.missingOrStale : [];
  if (missing.length > 0) {
    failures.push(`capability skills missing or stale: ${missing.join(', ')}`);
  }
  if (Array.isArray(input.harnesses)) {
    for (const h of input.harnesses) {
      if (!h || !h.data) continue;
      failures.push(...versionDrift(h.data, h.label || 'mod', !!h.requiresParsed));
    }
  } else {
    // Legacy shape: mod/pi keys supplied directly.
    if (input.mod) failures.push(...versionDrift(input.mod, 'mod', true));
    if (input.pi) failures.push(...versionDrift(input.pi, 'pi package', false));
  }
  return failures;
}

module.exports = {
  checkPersonaConfig: checkPersonaConfig,
  parseModsList: parseModsList,
  parsePiList: parsePiList,
  parseOmpPluginList: parseOmpPluginList,
  compareVersions: compareVersions,
  collectStrictFailures: collectStrictFailures,
};