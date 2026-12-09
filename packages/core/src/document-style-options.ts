import type { DocumentVerification, PacketArtifact } from './packets.ts';

export const documentStyleIds = ['compact', 'roomy'] as const;
export const paperSizes = ['letter', 'a4'] as const;
export type DocumentStyleId = (typeof documentStyleIds)[number];
export type PaperSize = (typeof paperSizes)[number];
// Formatted PDF body fonts, read from the computer's installed fonts and the fonts folder in the
// Pitchcrew data folder, whose complete families are offered too. Arial is the template font (DOCX
// names it too); a font that is not installed falls back to the metric-compatible Liberation Sans.
export const pdfFonts = ['Arial', 'Calibri', 'Georgia', 'Times New Roman'] as const;
export type PdfFont = string;
export const defaultPdfFont: PdfFont = 'Arial';
export type DocumentStyleSettings = { style: DocumentStyleId; paper?: PaperSize; font?: PdfFont };
export type PdfStyle = { style: DocumentStyleId; paper: PaperSize; font?: PdfFont };
export type PdfLayout = { style?: DocumentStyleId; paper: PaperSize; font?: PdfFont };
export const defaultDocumentStyle: DocumentStyleId = 'compact';
export const documentStyleLabels: Record<DocumentStyleId, string> = {
  compact: 'Compact sans-serif',
  roomy: 'Roomy serif',
};
export const paperSizeLabels: Record<PaperSize, string> = { letter: 'Letter', a4: 'A4' };

export interface DocumentStylePreview {
  pdf: PdfStyle;
  requiredPaper?: PaperSize;
  artifacts: PacketArtifact[];
  reports: DocumentVerification[];
  pages: Record<string, number>;
  wordAccepted: boolean;
  /** Families with all four styles in the fonts folder of the Pitchcrew data folder. */
  fonts: string[];
}

export const applicationDocumentSource = (label: string): PacketArtifact['source'] | null =>
  /cover/iu.test(label)
    ? 'coverLetter'
    : /r[eé]sum[eé]|\bcv\b|curriculum/iu.test(label)
      ? 'resume'
      : null;

export const acceptsFile = (
  accept: string,
  artifact: Pick<PacketArtifact, 'name' | 'mimeType'>,
) => {
  const types = accept
    .split(',')
    .map((type) => type.trim().toLowerCase())
    .filter(Boolean);
  return (
    !types.length ||
    types.some((type) =>
      type === '*/*'
        ? true
        : type.startsWith('.')
          ? artifact.name.toLowerCase().endsWith(type)
          : type.endsWith('/*')
            ? artifact.mimeType.startsWith(type.slice(0, -1))
            : artifact.mimeType === type,
    )
  );
};
