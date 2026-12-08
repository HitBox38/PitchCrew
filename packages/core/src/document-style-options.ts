import type { DocumentVerification, PacketArtifact } from './packets.ts';

export const documentStyleIds = ['compact', 'roomy'] as const;
export const paperSizes = ['letter', 'a4'] as const;
export type DocumentStyleId = (typeof documentStyleIds)[number];
export type PaperSize = (typeof paperSizes)[number];
export type DocumentStyleSettings = { style: DocumentStyleId; paper?: PaperSize };
export type PdfStyle = { style: DocumentStyleId; paper: PaperSize };
export type PdfLayout = { style?: DocumentStyleId; paper: PaperSize };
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
