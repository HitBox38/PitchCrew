import { defineConfig } from 'tsdown';

export default defineConfig([
  {
    entry: { main: 'src/main.ts', 'build-icon': '../../scripts/build-icon.ts' },
    format: 'esm',
    outDir: 'dist',
    dts: false,
    failOnWarn: true,
    deps: { neverBundle: ['electron'], alwaysBundle: ['ws', /^zod(?:\/|$)/] },
  },
  {
    // The Windows app archive's only code; a build of its own shares no chunk with main.
    entry: { bootstrap: 'src/bootstrap.ts' },
    format: 'esm',
    outDir: 'dist',
    clean: false,
    dts: false,
    failOnWarn: true,
    deps: { neverBundle: ['electron'] },
  },
  {
    // Sandboxed Electron preloads must be CommonJS, even though the host uses ESM.
    entry: ['src/preload.ts', 'src/browser-floating-preload.ts', 'src/browser-guest-preload.ts'],
    format: 'cjs',
    outDir: 'dist',
    clean: false,
    dts: false,
    failOnWarn: true,
    deps: { neverBundle: ['electron'] },
  },
  {
    // The local startup page is a classic script: file: documents cannot load ES modules.
    entry: { startup: 'startup/startup.ts' },
    format: 'iife',
    platform: 'browser',
    outDir: 'dist/startup',
    outputOptions: { entryFileNames: '[name].js' },
    clean: false,
    dts: false,
    failOnWarn: true,
    copy: [{ from: ['startup/index.html', 'startup/startup.css'], to: 'dist/startup' }],
  },
]);
