import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const readJson = (url: URL) => JSON.parse(readFileSync(fileURLToPath(url), 'utf8'));

const rootUrl = new URL('../../../package.json', import.meta.url);
const root = readJson(rootUrl);
const designSystem = readJson(new URL('../package.json', import.meta.url));

const patchPrefix = '@shadcn/react@';
const patchKeys = Object.keys(root.patchedDependencies ?? {}).filter((key) =>
  key.startsWith(patchPrefix),
);
const patchedVersion = (patchKeys[0] ?? '').slice(patchPrefix.length);

describe('patched @shadcn/react dependency', () => {
  it('declares the exact @shadcn/react version the patch targets', () => {
    expect(
      designSystem.dependencies['@shadcn/react'],
      `pin packages/design-system to "${patchedVersion}" (no range) or regenerate the patch with bun patch`,
    ).toBe(patchedVersion);
  });
});
