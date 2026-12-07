import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const nextConfig = (phase: string): NextConfig => {
  const development = phase === PHASE_DEVELOPMENT_SERVER;
  return {
    poweredByHeader: false,
    transpilePackages: ['@pitchcrew/design-system'],
    turbopack: { root },
    skipTrailingSlashRedirect: true,
    ...(development
      ? {
          rewrites: async () => [
            {
              source: '/relay/static/:path*',
              destination: 'https://eu-assets.i.posthog.com/static/:path*',
            },
            {
              source: '/relay/array/:path*',
              destination: 'https://eu-assets.i.posthog.com/array/:path*',
            },
            { source: '/relay/:path*', destination: 'https://eu.i.posthog.com/:path*' },
          ],
        }
      : { output: 'export' }),
  };
};

export default nextConfig;
