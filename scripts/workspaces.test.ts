import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import metadata from '../package.json' with { type: 'json' };
import landing from '../packages/landing/vercel.json' with { type: 'json' };
import coreManifest from '../packages/core/package.json' with { type: 'json' };
import { workspaces } from './workspace-manifests.ts';

const root = new URL('../', import.meta.url);
const rootPath = fileURLToPath(root);

test('published package metadata and deployment tools agree with the release pins', () => {
  const bunVersion = readFileSync(new URL('.bun-version', root), 'utf8').trim();
  assert.equal(metadata.engines.bun, bunVersion);
  assert.equal(metadata.packageManager, `bun@${bunVersion}`);
  for (const command of [landing.installCommand, landing.buildCommand])
    assert.ok(command.split(/\s+/).includes(metadata.packageManager), command);
  for (const manifest of workspaces)
    assert.equal(manifest.version, metadata.version, manifest.name);
});

test('declared workspace dependency graph is acyclic and preserves package boundaries', () => {
  const byName = new Map(workspaces.map((ws) => [ws.name, ws]));
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (name: string, stack: string[]) => {
    const current = state.get(name);
    if (current === 'done') return;
    if (current === 'visiting')
      assert.fail(`Workspace dependency cycle: ${[...stack, name].join(' -> ')}`);
    state.set(name, 'visiting');
    const ws = byName.get(name);
    if (ws) {
      for (const dep of ws.dependencies) {
        if (byName.has(dep)) visit(dep, [...stack, name]);
      }
    }
    state.set(name, 'done');
  };
  for (const ws of workspaces) visit(ws.name, []);

  // Leaf packages must not depend on any sibling workspace.
  for (const leaf of ['@pitchcrew/core', '@pitchcrew/design-system', '@pitchcrew/session-replay']) {
    const ws = byName.get(leaf);
    assert.ok(ws, `Missing workspace ${leaf}`);
    const internalDeps = [...ws.dependencies].filter((dep) => byName.has(dep));
    assert.deepEqual(internalDeps, [], `${leaf} must have no internal workspace dependencies`);
  }

  // Only orchestrator consumes @pitchcrew/adapters.
  for (const ws of workspaces) {
    if (ws.name === '@pitchcrew/orchestrator' || ws.name === '@pitchcrew/adapters') continue;
    assert.equal(
      ws.dependencies.has('@pitchcrew/adapters'),
      false,
      `${ws.name} must not depend on @pitchcrew/adapters`,
    );
  }
});

test('repo uses Oxlint and Oxfmt exclusively (no ESLint or Prettier)', () => {
  const forbiddenPackages = ['eslint', 'prettier'];
  const rootDeps = Object.keys({
    ...metadata.devDependencies,
  });
  for (const pkg of forbiddenPackages) {
    assert.equal(rootDeps.includes(pkg), false, `Root package.json must not depend on ${pkg}`);
  }
  for (const ws of workspaces) {
    for (const pkg of forbiddenPackages) {
      assert.equal(ws.dependencies.has(pkg), false, `${ws.name} must not depend on ${pkg}`);
    }
  }
  for (const config of [
    '.eslintrc',
    '.eslintrc.json',
    '.eslintrc.js',
    '.eslintrc.cjs',
    'eslint.config.js',
    'eslint.config.mjs',
    'eslint.config.ts',
    '.prettierrc',
    '.prettierrc.json',
    'prettier.config.js',
    'prettier.config.mjs',
  ]) {
    assert.equal(existsSync(join(rootPath, config)), false, `Unexpected legacy config: ${config}`);
  }
});

test('zod-free @pitchcrew/core browser subpaths never import zod at runtime', () => {
  const collectFiles = (dir: string): string[] => {
    if (!existsSync(dir)) return [];
    const results: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__') results.push(...collectFiles(full));
      } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
        results.push(full);
      }
    }
    return results;
  };

  // Grandfathered schema-sharing modules already imported by UI; no new UI subpath may pull in zod.
  const grandfatheredZodSubpaths = new Set(['./delegation-rounds', './telemetry-errors']);
  const zodFreeSubpaths = new Set<string>(['./states', './lifecycles', './hold-reasons']);
  for (const dir of ['packages/ui/src', 'packages/landing/src']) {
    for (const file of collectFiles(join(rootPath, dir))) {
      const content = readFileSync(file, 'utf8');
      for (const match of content.matchAll(
        /(?:^|\n)\s*import\s+(?!type\b)[^;]*?\bfrom\s+['"]@pitchcrew\/core\/([^'"]+)['"]/g,
      )) {
        const subpath = `./${match[1]}`;
        if (!grandfatheredZodSubpaths.has(subpath)) zodFreeSubpaths.add(subpath);
      }
    }
  }

  const exportsMap = coreManifest.exports as Record<string, string>;
  const checked = new Set<string>();
  const assertNoZod = (relativePath: string, chain: string[]) => {
    const abs = join(rootPath, 'packages/core', relativePath);
    if (checked.has(abs)) return;
    checked.add(abs);
    const source = readFileSync(abs, 'utf8');
    // Match runtime imports of zod (ignore `import type`).
    assert.equal(
      /(?:^|\n)\s*import\s+(?!type\b)[^;\n]*\bfrom\s+['"]zod['"]/.test(source),
      false,
      `Zod-free core module ${chain.join(' -> ')} must not import zod at runtime`,
    );
    for (const match of source.matchAll(
      /(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^;\n]*\bfrom\s+['"](\.[^'"]+)['"]/g,
    )) {
      const next = join(relativePath, '..', match[1]!).replaceAll('\\', '/');
      assertNoZod(next, [...chain, next]);
    }
  };

  for (const subpath of zodFreeSubpaths) {
    const target = exportsMap[subpath];
    assert.ok(target, `Missing @pitchcrew/core export for ${subpath}`);
    assertNoZod(target, [subpath]);
  }
});
