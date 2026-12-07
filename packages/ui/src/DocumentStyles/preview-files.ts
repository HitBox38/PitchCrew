import type { DocumentStylePreview, PacketArtifact } from '@pitchcrew/core';
import { documentStyleLabels } from '@pitchcrew/core/document-styles';
import type { ViewerFile } from '@/FileViewer/types.ts';

export type PreviewDocument = PacketArtifact['source'];

export const styleFile = (
  preview: DocumentStylePreview,
  source: PreviewDocument,
): ViewerFile | undefined => {
  const artifact = preview.artifacts.find((item) => item.source === source);
  if (!artifact) return;
  const title = source === 'resume' ? 'Resume' : 'Cover letter';
  return {
    id: artifact.digest,
    name: `${title} · ${documentStyleLabels[preview.pdf.style]}.pdf`,
    kind: 'pdf',
    mimeType: artifact.mimeType,
    bytes: artifact.bytes,
    pages: preview.pages[artifact.digest],
    findings: artifact.verification?.findings,
    downloadAllowed: false,
  };
};

export const previewFindings = (preview: DocumentStylePreview, source: PreviewDocument) =>
  preview.reports.find(
    (item) => item.name === (source === 'resume' ? 'resume.pdf' : 'cover_letter.pdf'),
  )?.findings ?? [];
