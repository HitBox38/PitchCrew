import { describe, expect, it } from 'vitest';
import { hiddenMarkdownNotice, isMarkdownPath } from '../helpers.ts';

describe('hiddenMarkdownNotice', () => {
  it('returns null for plain Markdown and code examples containing angle brackets', () => {
    expect(hiddenMarkdownNotice('')).toBeNull();
    expect(
      hiddenMarkdownNotice(
        [
          '# Note',
          '',
          'Use `<div>` in inline code or a fenced block:',
          '',
          '```html',
          '<!-- comment inside code -->',
          '<img src="https://example.invalid/a.png" />',
          '```',
        ].join('\n'),
      ),
    ).toBeNull();
  });

  it('detects raw HTML and HTML comments', () => {
    expect(hiddenMarkdownNotice('Hello <!-- hidden --> world')).toContain('Raw HTML or comments');
    expect(hiddenMarkdownNotice('<div>raw</div>')).toContain('Raw HTML or comments');
  });

  it('detects Markdown images and combined raw HTML + images', () => {
    expect(hiddenMarkdownNotice('![Diagram](https://example.invalid/x.png)')).toContain(
      'Image URLs',
    );
    expect(
      hiddenMarkdownNotice('![Diagram](https://example.invalid/x.png)\n\n<!-- hidden -->'),
    ).toContain('Raw HTML and images');
  });
});

describe('isMarkdownPath', () => {
  it('matches Markdown extensions and leaves plain-text or Drive doc paths in Source by default', () => {
    expect(isMarkdownPath('about-me/background.md')).toBe(true);
    expect(isMarkdownPath('docs/NOTES.MARKDOWN')).toBe(true);
    expect(isMarkdownPath('Work history/notes.txt')).toBe(false);
    expect(isMarkdownPath('Work history/Background')).toBe(false);
  });
});
