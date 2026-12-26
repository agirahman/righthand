const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const common = require(path.join(root, 'dist', 'harness', 'common', 'index.js'));
let failed = 0;

function check(name, condition) {
  if (condition) console.log(`OK: ${name}`);
  else {
    console.error(`FAIL: ${name}`);
    failed++;
  }
}

const surface = [
  'parseProfileFile', 'loadAllProfiles', 'loadAllPersonas', 'getRepoRoot',
  'getStatePath', 'readActivePersona', 'writeActivePersona', 'buildPersonaPrompt',
  'buildStatusLabel', 'parseRighthandArgs', 'completionCandidates', 'RETIRED_PERSONAS',
];
check('common API surface exports expected functions and retired list',
  surface.every((name) => Object.prototype.hasOwnProperty.call(common, name)) &&
  surface.slice(0, -1).every((name) => typeof common[name] === 'function') &&
  Array.isArray(common.RETIRED_PERSONAS) && common.RETIRED_PERSONAS.includes('editor'));

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-harness-parity-'));
try {
  const pkgDir = path.join(base, 'pkg', 'profiles');
  const pkgDivDir = path.join(base, 'pkgdiv', 'profiles');
  const userDir = path.join(base, 'user');
  const projDir = path.join(base, 'proj');
  fs.mkdirSync(pkgDir, { recursive: true });
  fs.mkdirSync(pkgDivDir, { recursive: true });
  fs.mkdirSync(userDir, { recursive: true });
  fs.mkdirSync(path.join(projDir, 'profiles'), { recursive: true });
  fs.mkdirSync(path.join(projDir, '.commandcode', 'profiles'), { recursive: true });

  fs.writeFileSync(path.join(pkgDir, 'index.md'), 'PKG BODY');
  fs.writeFileSync(path.join(pkgDivDir, 'renamed.md'), '---\nname: index\nrole: Renamed\nmode: readonly\n---\nPKG RENAMED BODY');
  fs.writeFileSync(path.join(userDir, 'index.md'), 'OLD USER BODY');
  fs.writeFileSync(path.join(userDir, 'editor.md'), 'RETIRED BODY');
  fs.writeFileSync(path.join(userDir, 'my-custom.md'), 'CUSTOM BODY');
  fs.writeFileSync(path.join(projDir, 'profiles', 'index.md'), 'PROJECT PROFILES BODY');
  fs.writeFileSync(path.join(projDir, '.commandcode', 'profiles', 'index.md'), 'PROJECT BODY');
  fs.writeFileSync(path.join(projDir, 'profiles', 'proj-custom.md'), 'PROJECT PROFILES CUSTOM BODY');
  fs.writeFileSync(path.join(projDir, '.commandcode', 'profiles', 'proj-custom.md'), 'PROJECT COMMANDCODE CUSTOM BODY');

  const profiles = common.loadAllProfiles(projDir, {
    packageDir: pkgDir,
    userDir,
    projectDirs: [],
  });
  check('shipped name resolves to package body', profiles.get('index')?.body === 'PKG BODY');

  const divProfiles = common.loadAllProfiles(projDir, {
    packageDir: pkgDivDir,
    userDir,
    projectDirs: [],
  });
  check('frontmatter name divergence blocks legacy copy', divProfiles.get('index')?.body === 'PKG RENAMED BODY');
  check('retired persona absent', !profiles.has('editor'));
  check('custom user persona loads', profiles.get('my-custom')?.body === 'CUSTOM BODY');

  const overridden = common.loadAllProfiles(projDir, {
    packageDir: pkgDir,
    userDir,
    projectDirs: [path.join(projDir, 'profiles'), path.join(projDir, '.commandcode', 'profiles')],
  });
  check('shipped project persona does not override the package body', overridden.get('index')?.body === 'PKG BODY');
  check('custom project .commandcode profile overrides project profiles', overridden.get('proj-custom')?.body === 'PROJECT COMMANDCODE CUSTOM BODY');

  const missingPkg = common.loadAllProfiles(projDir, {
    packageDir: path.join(base, 'no-such-pkg'),
    userDir,
    projectDirs: [],
  });
  check('missing package directory lets legacy file load as custom', missingPkg.get('index')?.body === 'OLD USER BODY');
  let zeroArgOk = false;
  try {
    common.loadAllProfiles(projDir);
    zeroArgOk = true;
  } catch {}
  check('zero-argument profile load does not throw', zeroArgOk);

  const shippedProfiles = common.loadAllProfiles(root, {
    packageDir: path.join(root, 'profiles'),
    userDir: path.join(base, 'missing-user'),
    projectDirs: [],
  });
  const shippedPersonas = common.loadAllPersonas(root, {
    packageDir: path.join(root, 'profiles'),
    userDir: path.join(base, 'missing-user'),
    projectDirs: [],
  });
  check('flat persona wrapper matches profile map size',
    shippedPersonas instanceof Map && shippedPersonas.size === shippedProfiles.size);
  check('flat persona entries use map keys and reduced shape',
    [...shippedPersonas].every(([key, persona]) => key === persona.name &&
      !Object.prototype.hasOwnProperty.call(persona, 'label') &&
      !Object.prototype.hasOwnProperty.call(persona, 'sourcePath')));

  check('repo root walk finds package root and profiles',
    common.getRepoRoot() === root && fs.existsSync(path.join(common.getRepoRoot(), 'profiles')));

  const stateDir = path.join(base, '.righthand', 'state');
  const legacyPath = path.join(base, '.righthand', 'active-persona.json');
  fs.mkdirSync(path.dirname(legacyPath), { recursive: true });
  fs.writeFileSync(legacyPath, JSON.stringify({ active: '  Legacy  ' }));
  check('legacy state fallback reads normalized persona', common.readActivePersona(base) === 'legacy');

  const canonicalPath = common.getStatePath(base);
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(canonicalPath, JSON.stringify({ active: 'Canonical' }));
  check('canonical state wins over legacy state', common.readActivePersona(base) === 'canonical');

  fs.writeFileSync(canonicalPath, '{');
  check('corrupt canonical state does not fall through', common.readActivePersona(base) === null);

  common.writeActivePersona(base, 'thumb');
  const written = JSON.parse(fs.readFileSync(canonicalPath, 'utf8'));
  check('atomic write persists active persona and timestamp',
    common.readActivePersona(base) === 'thumb' && written.active === 'thumb' && typeof written.updatedAt === 'string');
  check('atomic write leaves no temporary file',
    JSON.stringify(fs.readdirSync(stateDir).sort()) === JSON.stringify(['active-persona.json']));

  fs.writeFileSync(canonicalPath, '\uFEFF' + JSON.stringify({ active: 'bom' }));
  check('BOM-prefixed state file still parses', common.readActivePersona(base) === 'bom');
  common.writeActivePersona(base, 'thumb');

  const previousPersonaEnv = process.env.RIGHTHAND_PERSONA;
  try {
    process.env.RIGHTHAND_PERSONA = '  EnvOverride  ';
    check('env channel wins over the state file and normalizes',
      common.readActivePersona(base) === 'envoverride');
    process.env.RIGHTHAND_PERSONA = '   ';
    check('blank env channel falls through to the state file',
      common.readActivePersona(base) === 'thumb');
    delete process.env.RIGHTHAND_PERSONA;
    check('unset env channel reads the state file',
      common.readActivePersona(base) === 'thumb');
  } finally {
    if (previousPersonaEnv === undefined) delete process.env.RIGHTHAND_PERSONA;
    else process.env.RIGHTHAND_PERSONA = previousPersonaEnv;
  }

  const thumb = shippedProfiles.get('thumb');
  const piPrompt = `## Active RightHand Persona: thumb (Builder) [mode: writer]\n> ${thumb.desc}\n\n${thumb.body}`;
  check('default prompt exactly matches Pi adapter output',
    common.buildPersonaPrompt(thumb) === piPrompt);
  const modPrompt = `## Active RightHand persona: ${thumb.label} (writer)\nHerdr Tab: thumb\n\n${thumb.body}`;
  check('Command Code prompt options exactly match mod output',
    common.buildPersonaPrompt(thumb, {
      heading: 'persona',
      label: thumb.label,
      sections: ['Herdr Tab: ' + thumb.name],
      includeDesc: false,
    }) === modPrompt);

  check('status label formats active persona and clears with undefined',
    common.buildStatusLabel({ name: 'thumb', role: 'General Worker' }) === 'RightHand: thumb (General Worker)' &&
    common.buildStatusLabel(null) === undefined);

  const args = [
    ['', { action: 'pick' }],
    ['pick', { action: 'pick' }],
    ['list', { action: 'list' }],
    ['off', { action: 'off' }],
    ['none', { action: 'off' }],
    ['default', { action: 'off' }],
    [' Thumb ', { action: 'activate', name: 'thumb' }],
    ['Thumb', { action: 'activate', name: 'thumb' }],
  ];
  check('argument parsing matches all required aliases and normalization',
    args.every(([input, expected]) => JSON.stringify(common.parseRighthandArgs(input)) === JSON.stringify(expected)));

  const names = [...shippedProfiles.keys()];
  const allCandidates = common.completionCandidates(names, '');
  check('completion candidates include base commands first and all shipped personas',
    names.length === 6 && allCandidates?.length === 8 &&
    allCandidates[0].value === 'list' && allCandidates[1].value === 'off');
  check('completion candidates filter prefixes and return null when empty',
    JSON.stringify(common.completionCandidates(names, 'th')?.map((item) => item.value)) === JSON.stringify(['thumb']) &&
    common.completionCandidates(names, 'zzz') === null);
} finally {
  fs.rmSync(base, { recursive: true, force: true });
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

const harnessFiles = walk(path.join(root, 'harness')).filter((file) => file.endsWith('.ts'));
const duplicateDeclaration = /function\s+(?:parsePersona|parseProfileFile|getRepoRoot|getStatePath|readActivePersona|writeActivePersona)\s*\(/;
const outsideCommon = harnessFiles.filter((file) => !file.startsWith(path.join(root, 'harness', 'common') + path.sep));
check('no duplicated persona/state declarations outside harness/common',
  outsideCommon.every((file) => !duplicateDeclaration.test(fs.readFileSync(file, 'utf8'))));
const commonSource = harnessFiles
  .filter((file) => file.startsWith(path.join(root, 'harness', 'common') + path.sep))
  .map((file) => fs.readFileSync(file, 'utf8'))
  .join('\n');
const wrapper = /export function loadAllPersonas\([^)]*\)\s*:\s*Map<[\s\S]*?(?=\nexport function|\nexport const|\nexport interface|$)/.exec(commonSource);
check('common tree has no parsePersona and wrapper does not walk directories',
  !/function\s+parsePersona\s*\(/.test(commonSource) && !!wrapper && !/readdirSync\s*\(/.test(wrapper[0]));

const registry = require(path.join(root, 'harness', 'registry.js'));
const launchManifests = registry.listManifests().filter((m) => m.dispatchable === true);
check('every dispatchable manifest exposes a working buildLaunch contract',
  launchManifests.length > 0 && launchManifests.every((m) => {
    if (typeof m.buildLaunch !== 'function') return false;
    const built = m.buildLaunch('thumb', { model: 'reflection/beam:free' });
    return built && typeof built.bin === 'string' && built.bin !== '' &&
      Array.isArray(built.args) && built.args.every((a) => typeof a === 'string') &&
      built.env && typeof built.env === 'object' && !Array.isArray(built.env) &&
      Object.values(built.env).every((v) => typeof v === 'string');
  }));
const ompManifest = registry.getManifest('omp');
const ompBuilt = ompManifest.buildLaunch('thumb', {});
check('omp launch loads the repo extension explicitly and carries the persona env',
  ompBuilt.bin === 'omp' &&
  ompBuilt.args[0] === '-e' &&
  ompBuilt.args[1].endsWith(`.omp${path.sep}extensions${path.sep}righthand.ts`) &&
  ompBuilt.env.RIGHTHAND_PERSONA === 'thumb');
check('omp launch forwards a model as one argv token',
  JSON.stringify(ompManifest.buildLaunch('thumb', { model: ' reflection/beam:free ' }).args.slice(2)) ===
  JSON.stringify(['--model=reflection/beam:free']));

const opencodeManifest = registry.getManifest('opencode');
const opencodeBare = opencodeManifest.buildLaunch('middle', {});
check('opencode launch stays the interactive TUI when no model or prompt is forwarded',
  opencodeBare.bin === 'opencode' && opencodeBare.args.length === 0 &&
  opencodeBare.env.RIGHTHAND_PERSONA === 'middle');
check('opencode launch uses the run subcommand when a model is forwarded',
  JSON.stringify(opencodeManifest.buildLaunch('middle', { model: ' reflection/beam:free ' }).args) ===
  JSON.stringify(['run', '-m', 'reflection/beam:free', '--auto']));
check('opencode launch passes a prompt through the run subcommand',
  JSON.stringify(opencodeManifest.buildLaunch('middle', { prompt: ' fix the slice ' }).args) ===
  JSON.stringify(['run', '--auto', 'fix the slice']));

const codexManifest = registry.getManifest('codex');
const codexBare = codexManifest.buildLaunch('middle', {});
check('codex launch stays the interactive TUI when no model or prompt is forwarded',
  codexBare.bin === 'codex' && codexBare.args.length === 0 &&
  codexBare.env.RIGHTHAND_PERSONA === 'middle');
check('codex launch keeps the TUI and forwards a model as argv flags',
  JSON.stringify(codexManifest.buildLaunch('middle', { model: ' reflection/beam:free ' }).args) ===
  JSON.stringify(['-m', 'reflection/beam:free']));
check('codex launch switches to the exec subcommand when a prompt is forwarded',
  JSON.stringify(codexManifest.buildLaunch('middle', { prompt: ' fix the slice ' }).args) ===
  JSON.stringify(['exec', 'fix the slice']) &&
  JSON.stringify(codexManifest.buildLaunch('middle', { model: 'm', prompt: ' fix the slice ' }).args) ===
  JSON.stringify(['exec', '-m', 'm', 'fix the slice']));

const claudeManifest = registry.getManifest('claude');
const claudeBare = claudeManifest.buildLaunch('middle', {});
check('claude launch stays bare when no model or prompt is forwarded',
  claudeBare.bin === 'claude' && claudeBare.args.length === 0 &&
  claudeBare.env.RIGHTHAND_PERSONA === 'middle');
check('claude launch forwards a model and a prompt as argv flags',
  JSON.stringify(claudeManifest.buildLaunch('middle', { model: ' reflection/beam:free ', prompt: ' fix the slice ' }).args) ===
  JSON.stringify(['--model', 'reflection/beam:free', '-p', 'fix the slice']));

if (failed > 0) {
  console.error(`\nHarness parity validation FAILED with ${failed} errors.`);
  process.exit(1);
}
console.log(`\nALL harness parity checks passed (${surface.length} exports and behavioral fixtures).`);
