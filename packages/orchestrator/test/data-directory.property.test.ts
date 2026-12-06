import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  assertDataDirectoryOutsideInstall,
  assertDataDirectoryOutsideRepository,
} from '../src/data-directory.ts';

const segment = fc.string({
  unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'),
  minLength: 1,
  maxLength: 8,
});
const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});
const scratch = () => {
  const directory = mkdtempSync(join(tmpdir(), 'pitchcrew-boundary-'));
  directories.push(directory);
  return directory;
};

it('rejects every path inside the repository, including dot-prefixed names and aliases', async () => {
  const temporary = scratch();
  const repository = join(temporary, 'repository');
  const alias = join(temporary, 'alias');
  mkdirSync(repository);
  symlinkSync(repository, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const root = realpathSync(repository);
  await fc.assert(
    fc.property(fc.array(segment, { minLength: 1, maxLength: 4 }), segment, (inside, name) => {
      expect(() =>
        assertDataDirectoryOutsideRepository(repository, join(repository, ...inside)),
      ).toThrow('PITCHCREW_HOME must be outside the repository.');
      expect(() =>
        assertDataDirectoryOutsideRepository(repository, join(repository, `..${name}`)),
      ).toThrow('PITCHCREW_HOME must be outside the repository.');
      expect(() => assertDataDirectoryOutsideRepository(root, join(alias, name))).toThrow(
        'PITCHCREW_HOME must be outside the repository.',
      );
      expect(() =>
        assertDataDirectoryOutsideRepository(repository, join(repository, '..', `data-${name}`)),
      ).not.toThrow();
      expect(() =>
        assertDataDirectoryOutsideRepository(repository, join(temporary, `repository-${name}`)),
      ).not.toThrow();
    }),
    { numRuns: 20 },
  );
});

it('rejects a home inside the install or the folder an update sets aside', async () => {
  const temporary = scratch();
  const install = join(temporary, 'Pitchcrew');
  const resources = join(install, 'resources');
  mkdirSync(resources, { recursive: true });
  await fc.assert(
    fc.property(segment, (name) => {
      expect(() => assertDataDirectoryOutsideInstall(resources, join(install, name))).toThrow(
        'PITCHCREW_HOME must be outside the Pitchcrew installation folder.',
      );
      expect(() =>
        assertDataDirectoryOutsideInstall(resources, join(`${install}.update-old`, name)),
      ).toThrow('PITCHCREW_HOME must be outside the Pitchcrew installation folder.');
      expect(() =>
        assertDataDirectoryOutsideInstall(resources, join(temporary, `home-${name}`)),
      ).not.toThrow();
    }),
    { numRuns: 20 },
  );
});
