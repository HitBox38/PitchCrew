import { expect, it } from 'vitest';
import { questionPreview } from '../question-preview.ts';

it('extracts readable question text without inline formatting, URLs or later blocks', () => {
  expect(
    questionPreview({
      question:
        'Can you check **_this_** [brief](https://example.invalid) &amp; `notes`?\n\n1. Office',
    }),
  ).toBe('Can you check this brief & notes?');
  expect(questionPreview({ question: '1. ~~Old~~ **New** answer\n2. Another answer' })).toBe(
    'Old New answer',
  );
});

it('summarizes bound labels literally and renders personal application questions as Markdown', () => {
  const label = { question: '**Required**\nDescribe your work', applicationContextRevision: 'rev' };
  expect(questionPreview(label)).toBe('**Required** Describe your work');
  expect(questionPreview({ ...label, personalApplicationAnswer: true })).toBe(
    'Required Describe your work',
  );
});
