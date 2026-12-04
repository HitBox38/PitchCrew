import { build } from 'electron-builder';
import { join, resolve } from 'node:path';
import config from '../electron-builder.config.ts';
import metadata from '../package.json' with { type: 'json' };
import { writeRuntimeArchive } from './versioned-layout.ts';

// Fast compression keeps per-push builds bounded even with bundled Chromium.
process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL = '1';
await build({ config, publish: 'never' });
// Windows side-by-side updates download this archive of the installed payload.
if (process.platform === 'win32') {
  const output = resolve('dist/releases');
  const manifest = await writeRuntimeArchive({
    resources: join(output, 'win-unpacked', 'resources'),
    output,
    version: metadata.version,
  });
  console.log(
    `Runtime archive: ${manifest.file} (${manifest.size} bytes, ${manifest.entries} entries).`,
  );
}
