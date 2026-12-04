import { join } from 'node:path';
import { shellRoot } from './install-layout.ts';

/** Keep source launches equivalent across the production Bun runtime and Node test fixtures. */
export const sourceArguments = (entry: string, ...args: string[]) => [
  ...sourceExecArguments(),
  entry,
  ...args,
];

export const sourceExecArguments = () =>
  process.versions.bun
    ? ['--no-env-file', '--no-install', `--config=${join(shellRoot, 'bunfig.toml')}`]
    : process.env.PITCHCREW_BUNDLE
      ? []
      : ['--import', import.meta.resolve('tsx')];
