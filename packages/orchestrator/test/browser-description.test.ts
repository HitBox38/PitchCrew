import { expect, it } from 'vitest';
import fixture from './fixtures/job-boards/browser-posting.json';
import { browserJobDescription } from '../src/job-sources/browser-description.ts';

it.each([
  'Build accessible products.\n\nRequirements\n- React\n- TypeScript',
  'Quoted example:\n- paragraph: this is ordinary documentation',
])('leaves ordinary descriptions intact: %s', (description) => {
  expect(browserJobDescription(description, fixture.raw)).toBe(description);
});

it('decodes quoted source values without rewriting punctuation, Unicode or literal tokens', () => {
  const raw =
    '- heading "About \\"us\\"" [level=2]\n- paragraph: \'We say "hello": React & TypeScript—שלום. listitem: stays literal.\'\n- list:\n  - listitem: "Use C:\\\\tools and keep \\"quotes\\"."';
  expect(browserJobDescription(raw, raw)).toBe(
    'About "us"\n\nWe say "hello": React & TypeScript—שלום. listitem: stays literal.\n\n- Use C:\\tools and keep "quotes".',
  );
});

it.each([
  '- heading "About us" [level=2]\n- paragraph: "unterminated',
  '- heading "About us" [level=2]\n- paragraph:\n  - link "Important original wording"',
  '- heading "About us" [level=2]\n- paragraph: &text Original wording\n- paragraph: *text',
  '- heading "About us" [level=2]\n- paragraph: Original wording # must not disappear',
  '- main:\n  - heading "About us" [level=2]\n  - paragraph: Original wording',
])('refuses ambiguous conversion without dropping text: %s', (raw) => {
  expect(() => browserJobDescription(raw, raw)).toThrow('could not be converted safely');
});

it('converts an evidenced paragraph-only posting without requiring a heading', () => {
  const raw = '- paragraph: "Build accessible products: React & TypeScript."';
  expect(browserJobDescription(raw, raw)).toBe('Build accessible products: React & TypeScript.');
});
