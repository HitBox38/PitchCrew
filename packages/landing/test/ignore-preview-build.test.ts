import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const scriptSource = fileURLToPath(new URL('../ignore-preview-build.mjs', import.meta.url));
const tempDirs: string[] = [];

const runGit = (cwd: string, args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const write = (root: string, relativePath: string, content: string) => {
  const fullPath = join(root, relativePath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, 'utf8');
};

const commitAll = (cwd: string, message: string) => {
  runGit(cwd, ['add', '-A']);
  runGit(cwd, ['commit', '-m', message]);
  return runGit(cwd, ['rev-parse', 'HEAD']);
};

const createFixture = () => {
  const root = mkdtempSync(join(tmpdir(), 'pitchcrew-ignore-build-'));
  tempDirs.push(root);
  const remoteDir = join(root, 'remote.git');
  const workDir = join(root, 'work');
  mkdirSync(remoteDir, { recursive: true });
  mkdirSync(workDir, { recursive: true });

  runGit(remoteDir, ['init', '--bare', '--initial-branch=main']);
  runGit(remoteDir, ['config', 'uploadpack.allowAnySHA1InWant', 'true']);

  runGit(workDir, ['init', '--initial-branch=main']);
  runGit(workDir, ['config', 'user.email', 'fixture@pitchcrew.test']);
  runGit(workDir, ['config', 'user.name', 'Pitchcrew Fixture']);
  runGit(workDir, ['remote', 'add', 'origin', pathToFileURL(remoteDir).href]);

  write(workDir, 'package.json', '{"name":"pitchcrew"}\n');
  write(workDir, 'bun.lock', '{}\n');
  write(workDir, 'bunfig.toml', 'preload = []\n');
  write(workDir, 'patches/example.patch', 'patch\n');
  write(workDir, 'docs/notes.md', 'initial\n');
  write(workDir, 'packages/design-system/index.ts', 'export const token = 1;\n');
  write(workDir, 'packages/landing/page.tsx', 'export const page = 1;\n');
  copyFileSync(scriptSource, join(workDir, 'packages/landing/ignore-preview-build.mjs'));

  const mainSha = commitAll(workDir, 'initial');
  runGit(workDir, ['push', 'origin', 'main']);
  runGit(workDir, ['checkout', '-b', 'dev']);
  runGit(workDir, ['push', 'origin', 'dev']);

  const cloneShallow = (branch: string) => {
    const cloneDir = mkdtempSync(join(root, 'shallow-'));
    runGit(cloneDir, [
      'clone',
      '--depth=1',
      '--branch',
      branch,
      '--single-branch',
      pathToFileURL(remoteDir).href,
      '.',
    ]);
    return cloneDir;
  };

  const runIgnore = (repoDir: string, env: Record<string, string | undefined>) =>
    spawnSync(process.execPath, ['ignore-preview-build.mjs'], {
      cwd: join(repoDir, 'packages/landing'),
      encoding: 'utf8',
      env: {
        ...process.env,
        VERCEL_ENV: undefined,
        VERCEL_GIT_COMMIT_REF: undefined,
        VERCEL_GIT_PREVIOUS_SHA: undefined,
        VERCEL_GIT_REPO_OWNER: undefined,
        VERCEL_GIT_REPO_SLUG: undefined,
        ...env,
      },
    });

  return { workDir, mainSha, cloneShallow, runIgnore };
};

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('ignore-preview-build.mjs', () => {
  it('always builds non-preview deployments', () => {
    const { workDir, runIgnore } = createFixture();
    expect(runIgnore(workDir, { VERCEL_ENV: 'production' }).status).toBe(1);
    expect(runIgnore(workDir, {}).status).toBe(1);
  });

  it('skips docs-only commits on dev even after an earlier landing change on dev', () => {
    const { workDir, cloneShallow, runIgnore } = createFixture();
    write(workDir, 'packages/landing/page.tsx', 'export const page = 2;\n');
    const landingSha = commitAll(workDir, 'update landing on dev');
    write(workDir, 'docs/notes.md', 'docs update after landing change\n');
    commitAll(workDir, 'update docs on dev');
    runGit(workDir, ['push', 'origin', 'dev']);

    const shallow = cloneShallow('dev');
    const result = runIgnore(shallow, {
      VERCEL_ENV: 'preview',
      VERCEL_GIT_COMMIT_REF: 'dev',
      VERCEL_GIT_PREVIOUS_SHA: landingSha,
    });
    expect(result.status).toBe(0);
    expect(result.stderr).toContain('Skipping preview');
  });

  it('builds when a watched path changes since VERCEL_GIT_PREVIOUS_SHA in a shallow clone', () => {
    const { workDir, cloneShallow, runIgnore } = createFixture();
    write(workDir, 'docs/notes.md', 'first doc commit\n');
    const previousSha = commitAll(workDir, 'docs commit');
    write(workDir, 'packages/design-system/index.ts', 'export const token = 2;\n');
    commitAll(workDir, 'design system change');
    runGit(workDir, ['push', 'origin', 'dev']);

    const shallow = cloneShallow('dev');
    const result = runIgnore(shallow, {
      VERCEL_ENV: 'preview',
      VERCEL_GIT_COMMIT_REF: 'dev',
      VERCEL_GIT_PREVIOUS_SHA: previousSha,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Building preview');
  });

  it('skips the first preview of a feature branch that only changes non-watched files', () => {
    const { workDir, cloneShallow, runIgnore } = createFixture();
    runGit(workDir, ['checkout', '-b', 'feat/docs-only']);
    write(workDir, 'docs/notes.md', 'feature docs only\n');
    write(workDir, 'scripts/tool.ts', 'export const ok = true;\n');
    commitAll(workDir, 'docs and scripts only');
    runGit(workDir, ['push', 'origin', 'feat/docs-only']);

    const shallow = cloneShallow('feat/docs-only');
    const result = runIgnore(shallow, {
      VERCEL_ENV: 'preview',
      VERCEL_GIT_COMMIT_REF: 'feat/docs-only',
    });
    expect(result.status).toBe(0);
  });

  it('builds the first preview of a feature branch that changes landing or root lockfile', () => {
    const { workDir, cloneShallow, runIgnore } = createFixture();
    runGit(workDir, ['checkout', '-b', 'feat/lockfile']);
    write(workDir, 'bun.lock', '{"updated":true}\n');
    commitAll(workDir, 'update lockfile');
    runGit(workDir, ['push', 'origin', 'feat/lockfile']);

    const shallow = cloneShallow('feat/lockfile');
    const result = runIgnore(shallow, {
      VERCEL_ENV: 'preview',
      VERCEL_GIT_COMMIT_REF: 'feat/lockfile',
    });
    expect(result.status).toBe(1);
  });

  it('fails safe to building and logs stderr when the previous SHA cannot be fetched', () => {
    const { cloneShallow, runIgnore } = createFixture();
    const shallow = cloneShallow('dev');
    const result = runIgnore(shallow, {
      VERCEL_ENV: 'preview',
      VERCEL_GIT_COMMIT_REF: 'dev',
      VERCEL_GIT_PREVIOUS_SHA: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('failed to fetch previous commit');
  });
});
