import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const landingDir = dirname(fileURLToPath(import.meta.url));
const watchedPaths = [
  '.',
  '../design-system/',
  '../../package.json',
  '../../bun.lock',
  '../../bunfig.toml',
  '../../patches/',
];

const git = (args, cwd) => spawnSync('git', args, { cwd, encoding: 'utf8' });

const log = (message, detail) => {
  const suffix = detail?.trim() ? `\n${detail.trim()}` : '';
  console.error(`[ignore-preview-build] ${message}${suffix}`);
};

const resolveRemote = (env, cwd) => {
  if (git(['remote', 'get-url', 'origin'], cwd).status === 0) return 'origin';
  const owner = env.VERCEL_GIT_REPO_OWNER?.trim();
  const slug = env.VERCEL_GIT_REPO_SLUG?.trim();
  if (owner && slug && /^[\w.-]+$/.test(owner) && /^[\w.-]+$/.test(slug)) {
    return `https://github.com/${owner}/${slug}.git`;
  }
  return null;
};

const shouldSkipPreview = (env = process.env, cwd = landingDir) => {
  if (env.VERCEL_ENV !== 'preview') {
    log(`Building: VERCEL_ENV is ${env.VERCEL_ENV ?? '(unset)'}.`);
    return false;
  }

  const remote = resolveRemote(env, cwd);
  const previousSha = env.VERCEL_GIT_PREVIOUS_SHA?.trim() ?? '';
  let compareRef;
  let compareLabel;

  if (previousSha) {
    if (!/^[0-9a-f]{7,40}$/i.test(previousSha)) {
      log(`Building: invalid VERCEL_GIT_PREVIOUS_SHA (${previousSha}).`);
      return false;
    }
    const hasCommit = git(['cat-file', '-e', `${previousSha}^{commit}`], cwd);
    if (hasCommit.status !== 0) {
      if (!remote) {
        log(`Building: previous commit ${previousSha} is missing and no git remote is configured.`);
        return false;
      }
      const fetched = git(['fetch', '--no-tags', '--depth=1', remote, previousSha], cwd);
      if (fetched.status !== 0) {
        log(`Building: failed to fetch previous commit ${previousSha}.`, fetched.stderr);
        return false;
      }
    }
    compareRef = previousSha;
    compareLabel = previousSha.slice(0, 8);
  } else {
    if (!remote) {
      log('Building: no VERCEL_GIT_PREVIOUS_SHA and no git remote is configured.');
      return false;
    }
    const base = env.VERCEL_GIT_COMMIT_REF === 'dev' ? 'main' : 'dev';
    const fetched = git(['fetch', '--no-tags', '--depth=1', remote, `refs/heads/${base}`], cwd);
    if (fetched.status !== 0) {
      log(`Building: failed to fetch base branch ${base}.`, fetched.stderr);
      return false;
    }
    compareRef = 'FETCH_HEAD';
    compareLabel = base;
  }

  const diff = git(
    ['diff', '--quiet', '--no-ext-diff', '--no-renames', compareRef, 'HEAD', '--', ...watchedPaths],
    cwd,
  );
  if (diff.status === 0) {
    log(`Skipping preview: no watched landing files changed since ${compareLabel}.`);
    return true;
  }
  if (diff.status === 1) {
    log(`Building preview: watched landing files changed since ${compareLabel}.`);
    return false;
  }
  log(`Building: git diff against ${compareLabel} failed (exit ${diff.status}).`, diff.stderr);
  return false;
};

process.exitCode = shouldSkipPreview() ? 0 : 1;
