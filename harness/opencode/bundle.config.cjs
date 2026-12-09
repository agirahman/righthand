module.exports = [
  { entry: 'harness/opencode/extension.ts', dest: '.opencode-plugin/plugins/righthand/index.js', format: 'js', defaultExport: 'righthandOpenCodePlugin' },
  { entry: 'harness/opencode/tui.tsx', dest: '.opencode-plugin/plugins/righthand/tui.js', format: 'js', defaultExport: 'righthandOpenCodeTui' },
  // .mjs copies of the same generated bundles: the package's conditional
  // exports (root default and ./tui) point here so OpenCode native plugin
  // installation loads ESM without a root "type": "module" field.
  { entry: 'harness/opencode/extension.ts', dest: '.opencode-plugin/plugins/righthand/index.mjs', format: 'js', defaultExport: 'righthandOpenCodePlugin' },
  { entry: 'harness/opencode/tui.tsx', dest: '.opencode-plugin/plugins/righthand/tui.mjs', format: 'js', defaultExport: 'righthandOpenCodeTui' },
];
