import { expect, it } from 'vitest';
import fc from 'fast-check';
import { bodyText, countWords } from '../src/rules.ts';

const word = fc.string({
  unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'),
  minLength: 1,
  maxLength: 12,
});
const token = fc
  .string({ unit: fc.constantFrom(...'0123456789'), minLength: 6, maxLength: 10 })
  .map((value) => `tok${value}`);

it('omits link targets and LaTeX commands from packet word counts', async () => {
  await fc.assert(
    fc.property(fc.array(word, { minLength: 1, maxLength: 6 }), token, (words, secret) => {
      const prose = words.join(' ');
      expect(countWords(`${prose} [portal](https://example.com/${secret})`)).toBe(
        countWords(`${prose} portal`),
      );
      expect(bodyText(`${prose} [portal](https://example.com/${secret})`)).not.toContain(secret);
      expect(countWords(`${prose} \\href{https://example.com/${secret}}{portal}`)).toBe(
        countWords(`${prose} portal`),
      );
      expect(bodyText(`${prose} \\href{https://example.com/${secret}}{portal}`)).not.toContain(
        secret,
      );
      expect(countWords(`${prose} \\url{https://example.com/${secret}}`)).toBe(countWords(prose));
      expect(bodyText(`${prose} \\url{https://example.com/${secret}}`)).not.toContain(secret);
      expect(countWords(`${prose} \\vspace{-4pt}`)).toBe(countWords(prose));
      expect(countWords(`${prose} ![alt](https://cdn.example/${secret})`)).toBe(
        countWords(`${prose} alt`),
      );
      expect(countWords(`---\ntitle: ${secret}\n---\n${prose}`)).toBe(countWords(prose));
      expect(countWords(`${prose} <!-- ${secret} -->`)).toBe(countWords(prose));
      expect(bodyText(`${prose} <!-- ${secret} -->`)).not.toContain(secret);
    }),
    { numRuns: 40 },
  );
});
