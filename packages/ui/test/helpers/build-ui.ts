import { fileURLToPath } from 'node:url';
import type { InlineConfig } from 'vite';

/** Match the release JSX transform and React runtime, including builds started by Vitest. */
export const buildUi = async (config: InlineConfig = {}) => {
  const { build } = await import('vite');
  const nodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await build({
      root: fileURLToPath(new URL('../..', import.meta.url)),
      logLevel: 'warn',
      ...config,
    });
  } finally {
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
  }
};
