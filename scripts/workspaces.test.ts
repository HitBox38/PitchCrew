import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import metadata from '../package.json' with { type: 'json' };
import landing from '../packages/landing/vercel.json' with { type: 'json' };
import { workspaces } from './workspace-manifests.ts';

const root = new URL('../', import.meta.url);

test('published package metadata and deployment tools agree with the release pins', () => {
  const bunVersion = readFileSync(new URL('.bun-version', root), 'utf8').trim();
  assert.equal(metadata.engines.bun, bunVersion);
  assert.equal(metadata.packageManager, `bun@${bunVersion}`);
  for (const command of [landing.installCommand, landing.buildCommand])
    assert.ok(command.split(/\s+/).includes(metadata.packageManager), command);
  for (const manifest of workspaces)
    assert.equal(manifest.version, metadata.version, manifest.name);
});
