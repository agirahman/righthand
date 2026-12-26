const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const TEXT_EXTENSIONS = new Set(['.json', '.ts', '.mts', '.js', '.mjs', '.cjs', '.md']);
const SHIPPED_DIRS = [
  'guard',
  'harness',
  '.commandcode-mod',
  '.pi-plugin',
  '.opencode-plugin',
  '.omp',
  '.codex-plugin',
  '.antigravity-plugin',
  '.claude-plugin',
  'persona-prompts',
  'assets',
  'hooks',
  'bin',
  'dist',
  'profiles',
  'rules',
  'scripts',
  'skills',
  'types',
];
const SHIPPED_FILES = ['package.json', 'plugin.json', 'README.md', 'GUIDE.md', 'CONTRIBUTING.md', 'LICENSE'];

console.log('Checking shipped packaging files for UTF-8 BOM and resolvable manifests...');

let failed = 0;

function walk(dir, out) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (TEXT_EXTENSIONS.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

const candidates = [];
for (const file of SHIPPED_FILES) {
  const full = path.join(root, file);
  if (!fs.existsSync(full)) {
    console.error(`FAIL: [packaging] Missing shipped file: ${file}`);
    failed++;
    continue;
  }
  candidates.push(full);
}
for (const dir of SHIPPED_DIRS) {
  walk(path.join(root, dir), candidates);
}

// A leading UTF-8 BOM is invisible to editors but breaks JSON.parse consumers such as cmdc.
for (const file of candidates) {
  const buf = fs.readFileSync(file);
  if (buf.length >= 3 && buf[0] === BOM[0] && buf[1] === BOM[1] && buf[2] === BOM[2]) {
    console.error(`FAIL: [packaging] UTF-8 BOM present: ${path.relative(root, file)}`);
    failed++;
  }
}

// cmdc parses package.json without stripping a BOM and reads commandcode.mods from it.
const pkgPath = path.join(root, 'package.json');
let pkg;
try {
  pkg = JSON.parse(fs.readFileSync(pkgPath).toString('utf8'));
  console.log('OK Manifest: package.json parses from raw bytes');
} catch (e) {
  console.error(`FAIL: [packaging] package.json is not parseable as raw UTF-8 JSON: ${e.message}`);
  failed++;
}

if (pkg) {
  const mods = pkg.commandcode && Array.isArray(pkg.commandcode.mods) ? pkg.commandcode.mods : [];
  if (mods.length === 0) {
    console.error('FAIL: [packaging] package.json declares no commandcode.mods entries');
    failed++;
  }
  for (const entry of mods) {
    const abs = path.resolve(root, entry);
    if (!abs.startsWith(root + path.sep)) {
      console.error(`FAIL: [packaging] commandcode.mods entry escapes package root: ${entry}`);
      failed++;
    } else if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      console.error(`FAIL: [packaging] commandcode.mods entry does not resolve to a file: ${entry}`);
      failed++;
    } else {
      console.log(`OK Mod entry: ${entry}`);
    }
  }

  const expectedExports = {
    '.': {
      require: './dist/.commandcode-mod/mods/righthand.js',
      default: './.opencode-plugin/plugins/righthand/index.mjs',
    },
    './tui': './.opencode-plugin/plugins/righthand/tui.mjs',
  };
  if (JSON.stringify(pkg.exports) !== JSON.stringify(expectedExports)) {
    console.error('FAIL: [packaging] exports field mismatch: ' + JSON.stringify(pkg.exports));
    failed++;
  } else {
    console.log('OK Exports: conditional root/tui map Command Code require and OpenCode .mjs bundles');
    const targets = [expectedExports['.'].require, expectedExports['.'].default, expectedExports['./tui']];
    for (const target of targets) {
      const abs = path.resolve(root, target);
      if (!abs.startsWith(root + path.sep)) {
        console.error(`FAIL: [packaging] exports target escapes package root: ${target}`);
        failed++;
      } else if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        console.error(`FAIL: [packaging] exports target does not resolve to a file: ${target}`);
        failed++;
      } else {
        console.log(`OK Export target: ${target}`);
      }
    }
  }
  if (JSON.stringify(pkg.main) !== JSON.stringify('dist/.commandcode-mod/mods/righthand.js')) {
    console.error(`FAIL: [packaging] main changed: ${pkg.main}`);
    failed++;
  }
  if (pkg.type !== undefined) {
    console.error('FAIL: [packaging] root "type" field must stay unset for conditional exports: ' + pkg.type);
    failed++;
  }
  if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
    console.error('FAIL: [packaging] runtime dependencies added: ' + JSON.stringify(pkg.dependencies));
    failed++;
  }

  // A Codex plugin install pins its cache directory by manifest version, so a
  // stale `.codex-plugin/plugin.json` or marketplace entry misreports installs.
  try {
    const codexManifest = JSON.parse(fs.readFileSync(path.join(root, '.codex-plugin', 'plugin.json'), 'utf8'));
    const marketplace = JSON.parse(fs.readFileSync(path.join(root, '.agents', 'plugins', 'marketplace.json'), 'utf8'));
    const marketplaceEntry = Array.isArray(marketplace.plugins) && marketplace.plugins.find((p) => p.name === 'righthand');
    if (codexManifest.version !== pkg.version || !marketplaceEntry || marketplaceEntry.version !== pkg.version) {
      console.error(`FAIL: [packaging] Codex manifest/marketplace version drift (package ${pkg.version}, plugin ${codexManifest.version}, marketplace ${marketplaceEntry && marketplaceEntry.version})`);
      failed++;
    } else {
      console.log('OK Codex manifest and marketplace versions match package.json');
    }
  } catch (error) {
    console.error(`FAIL: [packaging] unable to read Codex manifest/marketplace: ${error.message}`);
    failed++;
  }

  // Antigravity installs the plugin directory as-is, so a stale
  // `.antigravity-plugin/plugin.json` version misreports installed copies.
  try {
    const antigravityManifest = JSON.parse(fs.readFileSync(path.join(root, '.antigravity-plugin', 'plugin.json'), 'utf8'));
    if (antigravityManifest.version !== pkg.version || antigravityManifest.name !== 'righthand') {
      console.error(`FAIL: [packaging] Antigravity manifest version/name drift (package ${pkg.version}, plugin ${antigravityManifest.name} v${antigravityManifest.version})`);
      failed++;
    } else {
      console.log('OK Antigravity manifest version matches package.json');
    }
  } catch (error) {
    console.error(`FAIL: [packaging] unable to read Antigravity manifest: ${error.message}`);
    failed++;
  }

  // Claude Code installs the plugin through its own marketplace entry pinned
  // to a cache directory, so a stale `.claude-plugin` plugin manifest or
  // marketplace copy misreports installed sessions.
  try {
    const claudeManifest = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
    const claudeMarketplace = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'marketplace.json'), 'utf8'));
    const claudeEntry = Array.isArray(claudeMarketplace.plugins) && claudeMarketplace.plugins.find((p) => p.name === 'righthand');
    if (claudeManifest.name !== 'righthand' || claudeManifest.version !== pkg.version || !claudeEntry || claudeEntry.version !== pkg.version) {
      console.error(`FAIL: [packaging] Claude manifest/marketplace version drift (package ${pkg.version}, plugin ${claudeManifest.name} v${claudeManifest.version}, marketplace ${claudeEntry && claudeEntry.version})`);
      failed++;
    } else {
      console.log('OK Claude manifest and marketplace versions match package.json');
    }
  } catch (error) {
    console.error(`FAIL: [packaging] unable to read Claude manifest/marketplace: ${error.message}`);
    failed++;
  }

  // Codex discovers the plugin through the shipped `.codex-plugin/plugin.json`
  // (plus the marketplace root and the hook bundle), so those paths must stay
  // in `files` or a published package loses its Codex plugin surface.
  const files = Array.isArray(pkg.files) ? pkg.files : [];
  const codexSurface = ['.codex-plugin', 'hooks', 'plugin.json'];
  if (codexSurface.every((entry) => files.indexOf(entry) !== -1)) {
    console.log('OK Files: Codex plugin manifest, hook bundle, and marketplace root ship');
  } else {
    for (const entry of codexSurface) {
      if (files.indexOf(entry) === -1) {
        console.error(`FAIL: [packaging] package.json files missing Codex surface: ${entry}`);
        failed++;
      }
    }
  }

  // Antigravity installs the directory as a plugin: manifest, hooks.json, the
  // hook bundle (re-bundled by the installer into the plugin dir), and the
  // discovered skills/assets must all ship. Root agents/ is deliberately absent:
  // both Antigravity and Claude Code auto-discover it as subagent definitions,
  // while RightHand personas are injected into the main session.
  const antigravitySurface = ['.antigravity-plugin', 'hooks.json', 'hooks', 'skills', 'assets'];
  if (antigravitySurface.every((entry) => files.indexOf(entry) !== -1)) {
    console.log('OK Files: Antigravity manifest, hooks.json, hook bundle, skills, and assets ship');
  } else {
    for (const entry of antigravitySurface) {
      if (files.indexOf(entry) === -1) {
        console.error(`FAIL: [packaging] package.json files missing Antigravity surface: ${entry}`);
        failed++;
      }
    }
  }
  if (files.includes('agents') || fs.existsSync(path.join(root, 'agents'))) {
    console.error('FAIL: [packaging] root agents/ is shipped/present and would be auto-discovered as subagents');
    failed++;
  }
  if (files.indexOf('persona-prompts') === -1) {
    console.error('FAIL: [packaging] package.json files missing generated persona-prompts');
    failed++;
  }

  // Claude Code discovers the plugin through the shipped `.claude-plugin/`
  // manifests (marketplace.json + plugin.json) and the hook bundle, so those
  // paths must stay in `files` or a published package loses its Claude
  // plugin surface.
  const claudeSurface = ['.claude-plugin', 'hooks'];
  if (claudeSurface.every((entry) => files.indexOf(entry) !== -1)) {
    console.log('OK Files: Claude plugin manifests and hook bundle ship');
  } else {
    for (const entry of claudeSurface) {
      if (files.indexOf(entry) === -1) {
        console.error(`FAIL: [packaging] package.json files missing Claude surface: ${entry}`);
        failed++;
      }
    }
  }
}

if (failed > 0) {
  console.error(`\nPackaging validation FAILED with ${failed} errors.`);
  process.exit(1);
}

console.log('\nALL packaging checks passed.');
