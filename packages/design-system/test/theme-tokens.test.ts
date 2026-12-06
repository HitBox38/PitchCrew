import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cn, themeMergeTokens } from '../src/lib/utils.ts';

const themeCss = readFileSync(
  fileURLToPath(new URL('../src/styles/theme.css', import.meta.url)),
  'utf8',
);

const themeInlineBlock = () => {
  const match = themeCss.match(/@theme\s+inline\s*\{([\s\S]*?)\n\}/);
  if (!match) throw new Error('Could not find @theme inline block in theme.css');
  return match[1]!;
};

const tokensFor = (prefix: 'text' | 'shadow' | 'ease') => {
  const block = themeInlineBlock();
  const names = new Set<string>();
  const pattern = new RegExp(`--${prefix}-([a-z0-9-]+)\\s*:`, 'g');
  for (const match of block.matchAll(pattern)) {
    const name = match[1]!;
    if (name.includes('--')) continue;
    names.add(name);
  }
  return [...names].toSorted();
};

describe('design-system tailwind-merge token sync', () => {
  it('registers every @theme inline text, shadow, and ease token in cn()', () => {
    expect([...themeMergeTokens.text].toSorted()).toEqual(tokensFor('text'));
    expect([...themeMergeTokens.shadow].toSorted()).toEqual(tokensFor('shadow'));
    expect([...themeMergeTokens.ease].toSorted()).toEqual(tokensFor('ease'));
  });

  it('keeps text size tokens distinct from text color utilities', () => {
    for (const token of themeMergeTokens.text)
      expect(cn('text-ink', `text-${token}`)).toBe(`text-ink text-${token}`);
  });
});
