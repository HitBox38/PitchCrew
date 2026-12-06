import { expect, it } from 'vitest';
import type { Card } from '@pitchcrew/core';
import { exportFormats, suggestedExportFormat } from '../export-format.ts';

const form = (fields: { label: string; accept: string }[]) =>
  ({
    applicationContext: {
      form: {
        status: 'inspected',
        fields: fields.map((field) => ({ ...field, type: 'file', visible: true, disabled: false })),
      },
    },
  }) as unknown as Card;

it('suggests an export format from the inspected uploads, never claiming one is universal', () => {
  const unchecked = suggestedExportFormat({} as Card);
  expect(unchecked.format).toBe('pdf');
  expect(unchecked.reason).toContain('hasn’t checked');
  expect(suggestedExportFormat(form([{ label: 'Resume', accept: '.pdf,.docx' }])).format).toBe(
    'pdf',
  );
  expect(suggestedExportFormat(form([{ label: 'Resume/CV', accept: '' }])).format).toBe('pdf');
  expect(suggestedExportFormat(form([{ label: 'Resume', accept: '.doc,.docx' }]))).toMatchObject({
    format: 'docx',
    reason: expect.stringContaining('accepts Word'),
  });
  const word = suggestedExportFormat(
    form([
      { label: 'Resume', accept: '.docx' },
      { label: 'Cover letter', accept: '.pdf,.docx' },
    ]),
  );
  expect(word.format).toBe('docx');
  expect(word.reason).not.toContain('not PDF');
  expect(
    suggestedExportFormat(
      form([
        { label: 'Resume', accept: 'application/pdf' },
        { label: 'Cover letter', accept: '.docx' },
      ]),
    ).format,
  ).toBe('both');
  const text = suggestedExportFormat(form([{ label: 'Resume', accept: '.txt' }]));
  expect(text.format).toBe('markdown');
  expect(text.reason).toContain('Resume (.txt)');
  // Uploads that are not resume or cover letter fields do not decide the format.
  expect(suggestedExportFormat(form([{ label: 'Portfolio', accept: '.zip' }])).format).toBe('pdf');
  expect(exportFormats('both')).toEqual(['pdf', 'docx']);
  expect(exportFormats('markdown')).toEqual([]);
  expect(exportFormats('docx')).toEqual(['docx']);
});
