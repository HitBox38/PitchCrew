import { spawnSync } from 'node:child_process';

const git = (...args: string[]) => spawnSync('git', args, { encoding: 'utf8' });

const shouldSkipPreview = () => {
  if (process.env.VERCEL_ENV !== 'preview') return false;

  const shallow = git('rev-parse', '--is-shallow-repository');
  if (shallow.status !== 0) return false;

  const base = process.env.VERCEL_GIT_COMMIT_REF === 'dev' ? 'main' : 'dev';
  const history = shallow.stdout.trim() === 'true' ? ['--unshallow'] : [];
  const fetch = git(
    'fetch',
    '--no-tags',
    '--filter=blob:none',
    ...history,
    'origin',
    `refs/heads/${base}`,
  );
  if (fetch.status !== 0) return false;

  // Use the whole PR diff, since the latest commit may only change unrelated files.
  return (
    git(
      'diff',
      '--quiet',
      '--no-ext-diff',
      '--no-renames',
      '--merge-base',
      'FETCH_HEAD',
      'HEAD',
      '--',
      '.',
      '../design-system/',
      '../../package.json',
      '../../bun.lock',
      '../../bunfig.toml',
      '../../patches/',
    ).status === 0
  );
};

process.exitCode = shouldSkipPreview() ? 0 : 1;
