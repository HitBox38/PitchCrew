import { expect, it } from 'vitest';
import { jsonBytes, readProfilePage } from '../src/crew/gateway/read-pages.ts';

it('returns an empty profile and the complete value of an empty note', () => {
  expect(readProfilePage([], {})).toEqual({ profile: [] });
  expect(readProfilePage([{ name: 'empty.md', content: '' }], { name: 'empty.md' })).toEqual({
    field: 'empty.md',
    value: '',
  });
});

it('returns a files array at exactly 6 KiB and pages it one byte later, independent of input order', () => {
  const profile = Array.from({ length: 32 }, (_, i) => ({
    name: String(i).padStart(3, '0') + 'a'.repeat(160) + '.md',
    content: 'example',
  }));
  const index = () =>
    profile.map(({ name, content }) => ({ name, bytes: Buffer.byteLength(content) }));
  const padding = 6144 - jsonBytes(index());
  profile.forEach((file, i) => {
    file.name = 'a'.repeat(Math.floor(padding / 32) + Number(i < padding % 32)) + file.name;
  });
  expect(jsonBytes(index())).toBe(6144);
  const sorted = () => index().sort((a, b) => (a.name < b.name ? -1 : 1));
  expect(readProfilePage(profile, {})).toEqual({ files: sorted() });
  profile[0]!.name = 'z' + profile[0]!.name;
  let cursor: string | null = null;
  let json = '';
  do {
    const page = readProfilePage(profile.reverse(), { cursor: cursor ?? undefined }) as {
      text: string;
      nextCursor: string | null;
    };
    expect(page).toMatchObject({ field: 'files', encoding: 'json' });
    expect(jsonBytes(page)).toBeLessThan(8192);
    json += page.text;
    cursor = page.nextCursor;
    if (cursor)
      expect(() => readProfilePage(profile.slice(1), { cursor })).toThrow(/cursor expired/);
  } while (cursor);
  expect(JSON.parse(json)).toEqual(sorted());
});

it('preserves Unicode page boundaries and binds note cursors to the filename and contents', () => {
  const content = 'a'.repeat(3071) + '😀' + 'é'.repeat(6000);
  const profile = ['first.md', 'second.md'].map((name) => ({ name, content }));
  const name = 'first.md';
  const first = readProfilePage(profile, { name }) as { text: string; nextCursor: string };
  expect(first.text).toBe('a'.repeat(3071));
  const cursor = first.nextCursor;
  expect(() => readProfilePage(profile, { name: 'second.md', cursor })).toThrow(/cursor expired/);
  expect(() => readProfilePage(profile, { cursor })).toThrow(/cursor expired/);
  expect(() => readProfilePage([{ name, content: content + 'x' }], { name, cursor })).toThrow(
    /cursor expired/,
  );
  let nextCursor: string | null = cursor;
  let restored = first.text;
  while (nextCursor) {
    const page = readProfilePage(profile, { name, cursor: nextCursor }) as {
      text: string;
      nextCursor: string | null;
    };
    restored += Buffer.from(page.text).toString('utf8');
    nextCursor = page.nextCursor;
  }
  expect(restored).toBe(content);
});
