import { z } from 'zod';
import { documentStyleIds, paperSizes } from './document-style-options.ts';

export const documentStyleId = z.enum(documentStyleIds);
export const paperSize = z.enum(paperSizes);
export const documentStyleSettings = z
  .object({
    style: documentStyleId,
    paper: paperSize.optional(),
    font: z.string().trim().min(1).max(100).optional(),
  })
  .strict();
export const documentStylePreviewInput = documentStyleSettings.extend({
  content: z.enum(['sample', 'draft']),
});

export * from './document-style-options.ts';
