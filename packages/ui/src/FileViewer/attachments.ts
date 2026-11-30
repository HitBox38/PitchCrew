import type { ApprovalRequest } from '@/components/InboxView/types.ts';
import { packetExportFileName } from '@pitchcrew/core/packet-files';
import { readableWordCount } from '@/lib/readable-word-count.ts';
import { fileNotes } from '@/lib/document-findings.ts';
import type { ViewerFile } from './types.ts';
const sourceNames = {
  resume: 'resume.md',
  coverLetter: 'cover_letter.md',
  formAnswers: 'form_answers.md',
  note: 'note.md',
} as const;

/** History can search and count the files of a settled request before its evidence is opened. */
export const attachmentNames = (request: ApprovalRequest): string[] => {
  if (request.kind === 'browser' && request.approval.evidenceFiles)
    return request.approval.evidenceFiles;
  return attachmentFiles(request).map((file) => file.name);
};

export const attachmentFiles = (
  request: ApprovalRequest,
  pages?: Record<string, number>,
): ViewerFile[] => {
  if (request.kind === 'browser') {
    const browser = request.approval;
    return [
      ...(browser.page.screenshot
        ? [
            {
              id: 'screenshot',
              name: 'captured-page.jpg',
              kind: 'image' as const,
              mimeType: 'image/jpeg',
              bytes: browser.page.screenshot,
              downloadAllowed: true,
            },
          ]
        : []),
      {
        id: 'page-text',
        name: 'captured-page.txt',
        kind: 'text',
        mimeType: 'text/plain',
        text: browser.page.text,
        downloadAllowed: true,
      },
      ...(browser.uploadPreview
        ? [
            {
              id: 'upload-preview',
              name: 'upload-preview.txt',
              kind: 'text' as const,
              mimeType: 'text/plain',
              text: browser.uploadPreview,
              downloadAllowed: true,
            },
          ]
        : []),
      ...(browser.uploadContent !== undefined
        ? [
            {
              id: 'upload-content',
              name: 'upload-content.txt',
              kind: 'text' as const,
              mimeType: 'text/plain',
              text: browser.uploadContent,
              downloadAllowed: true,
            },
          ]
        : []),
    ];
  }
  const packet = request.approval;
  const downloadAllowed = packet.status === 'consumed' && !!packet.exportDirectory;
  return [
    ...(packet.artifacts ?? []).map((artifact): ViewerFile => ({
      id: artifact.digest,
      name: packetExportFileName(packet.packet.resume, artifact.name),
      kind: artifact.mimeType === 'application/pdf' ? 'pdf' : 'docx',
      mimeType: artifact.mimeType,
      bytes: artifact.bytes,
      text: packet.packet[artifact.source],
      downloadAllowed,
      pages: pages?.[artifact.digest],
      findings: fileNotes(
        (
          packet.documentVerification?.find((report) => report.name === artifact.name) ??
          artifact.verification
        )?.findings,
      ),
    })),
    ...Object.entries(sourceNames).map(([source, name]): ViewerFile => ({
      id: name,
      name: packetExportFileName(packet.packet.resume, name),
      kind: 'markdown',
      mimeType: 'text/markdown;charset=utf-8',
      text: packet.packet[source as keyof typeof sourceNames],
      downloadAllowed,
    })),
  ];
};
const fileSize = (file: ViewerFile) => {
  const bytes = file.bytes
    ? Math.floor((file.bytes.length * 3) / 4) -
      (file.bytes.endsWith('==') ? 2 : file.bytes.endsWith('=') ? 1 : 0)
    : new TextEncoder().encode(file.text ?? '').length;
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
};
export const downloadFile = (file: ViewerFile) => {
  if (!file.downloadAllowed)
    throw new Error('Choose a submission method to export this packet first.');
  const contents = file.bytes
    ? Uint8Array.from(atob(file.bytes), (character) => character.charCodeAt(0))
    : (file.text ?? '');
  const url = URL.createObjectURL(new Blob([contents], { type: file.mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};
export const fileFormat = (file: Pick<ViewerFile, 'kind'>) =>
  file.kind === 'markdown' ? 'Markdown' : file.kind === 'text' ? 'Text' : file.kind.toUpperCase();
/** Pages (estimated for Word), words in the source text and size, for an attachment tile. */
export const fileFacts = (file: ViewerFile) =>
  [
    file.pages
      ? `${file.kind === 'docx' ? 'about ' : ''}${file.pages} page${file.pages === 1 ? '' : 's'}`
      : '',
    file.text && file.kind !== 'image' ? `${readableWordCount(file.text)} words` : '',
    fileSize(file),
  ]
    .filter(Boolean)
    .join(' · ');
