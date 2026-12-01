import { build } from 'esbuild'

// Harness supplies React and its UI kit in the renderer. Ship a ready-to-load entry for Git installs.
await build({
  entryPoints: ['src/desktop/index.jsx'],
  outfile: 'dist/client.js',
  bundle: true,
  format: 'cjs',
  jsx: 'automatic',
  target: 'es2022',
  external: ['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives'],
  loader: { '.css': 'text' },
  banner: {
    js: "window.__ModuleLoader__.load({ id: 'dsh-pod', factory(require) { const module = { exports: {} };",
  },
  footer: { js: 'return module.exports; } });' },
})
