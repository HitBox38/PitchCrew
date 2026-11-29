import { expect, it } from 'vitest';
import { comeetPageLink } from '../src/job-sources/comeet-page.ts';
import { comeetFixtureToken } from './helpers/job-boards.ts';
import { postingLinks } from './helpers/job-links.ts';

const config = (uid = 'A1.B2C', token = comeetFixtureToken) =>
  `<script>COMEET.init(${JSON.stringify({ 'company-uid': uid, token })});</script>`;

it('only reads unambiguous public configuration for the expected company and position', () => {
  expect(comeetPageLink(config(), postingLinks.comeet.link)).toContain(
    '/jobs/A1.B2C/A1.00D?token=',
  );
  expect(comeetPageLink(config('B2.C3D'), postingLinks.comeet.link)).toBeNull();
  expect(comeetPageLink(config('A1.B2C', '../invalid'), postingLinks.comeet.link)).toBeNull();
  expect(comeetPageLink(config() + config('B2.C3D'), 'https://example.com/jobs/A1.00D')).toBeNull();
  for (const path of ['jobs', 'A1.00D-evil', 'A1.00D-B2.C3D-C3.D4E'])
    expect(comeetPageLink(config(), `https://example.com/careers/${path}`)).toBeNull();
  expect(comeetPageLink(config(), 'https://example.com/careers/A1.00D-B2.C3D/')).toContain(
    '/A1.00D?token=',
  );
});

it('never executes expressions or accepts configuration outside scripts', () => {
  expect(
    comeetPageLink('<script>COMEET.init(globalThis.secret)</script>', postingLinks.comeet.link),
  ).toBeNull();
  expect(comeetPageLink(config().replaceAll('script', 'p'), postingLinks.comeet.link)).toBeNull();
});
