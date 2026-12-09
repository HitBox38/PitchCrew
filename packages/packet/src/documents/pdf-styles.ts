import type { PdfLayout } from '@pitchcrew/core';
import { defaultPdfFont } from '@pitchcrew/core/document-styles';
import { templates, type Template } from './template.ts';
import type { DocumentKind } from './types.ts';

export const pdfTemplate = (kind: DocumentKind, style?: PdfLayout): Template => {
  const base = templates[kind];
  if (!style) return base;
  const page = pdfPageSize(style.paper);
  if (!style.style) return { ...base, page };
  const roomy = style.style === 'roomy';
  const resume = kind === 'resume';
  return {
    ...base,
    page,
    margin: resume ? (roomy ? 42 : 30) : roomy ? 57 : 43,
    size: 11.25,
    leading: roomy ? 16.5 : 15.1,
    paragraphAfter: resume ? (roomy ? 8 : 5) : roomy ? 12 : 9,
    itemAfter: roomy ? 2.6 : 1.25,
    headings: [
      {
        size: roomy ? 32 : 26,
        leading: roomy ? 38 : 31,
        before: 0,
        after: roomy ? 7 : 5,
        rule: false,
      },
      {
        size: roomy ? 16 : 11,
        leading: roomy ? 20 : 14,
        before: roomy ? 13 : 7,
        after: 5,
        rule: !roomy,
      },
      { size: 11.25, leading: roomy ? 15 : 14, before: roomy ? 7 : 4, after: 1, rule: false },
      base.headings[3],
    ],
  };
};

export const pdfPageSize = (paper: PdfLayout['paper']): [number, number] =>
  paper === 'a4' ? [(210 * 72) / 25.4, (297 * 72) / 25.4] : [612, 792];

// The fonts a formatted PDF should embed: the body font and, for roomy, its serif heading font.
export const requestedPdfFonts = (style?: PdfLayout) => [
  style?.font ?? defaultPdfFont,
  ...(style?.style === 'roomy' ? ['Liberation Serif'] : []),
];
