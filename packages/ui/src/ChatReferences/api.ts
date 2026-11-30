import { sessionFetch } from '../session.ts';
import { chatAttachmentMime } from '@pitchcrew/core/chat-attachments';
import { parseFileCitation } from '@pitchcrew/core/chat-citations';
import type { ViewerFile } from '@/FileViewer/types.ts';
import { loadPacketApproval } from '@/components/InboxView/api.ts';
import { citationFile } from './file-citations.ts';

export const loadCitationFile = async (url: string, signal: AbortSignal): Promise<ViewerFile> => {
  const target = parseFileCitation(url);
  if (target?.kind === 'packet') {
    const { approval } = await loadPacketApproval(target.ids[0], signal);
    const file = citationFile(url, { roles: [], skills: [], approvals: [approval] });
    if (!file) throw new Error('This packet file is no longer available.');
    return file;
  }
  if (target?.kind !== 'attachment') throw new Error('This file reference is unavailable.');
  const [messageId, fileId] = target.ids.map(encodeURIComponent);
  const response = await sessionFetch(`/api/chat/messages/${messageId}/attachments/${fileId}`, {
    signal,
  });
  if (!response.ok) throw new Error('This attachment is no longer available.');
  const name = decodeURIComponent(
    response.headers.get('Content-Disposition')?.split("UTF-8''")[1] ?? '',
  );
  const mimeType = chatAttachmentMime(name);
  if (!mimeType) throw new Error('This attachment cannot be previewed.');
  const blob = await response.blob();
  const kind =
    mimeType === 'application/pdf'
      ? 'pdf'
      : mimeType.includes('wordprocessingml')
        ? 'docx'
        : mimeType.startsWith('image/')
          ? 'image'
          : mimeType === 'text/markdown'
            ? 'markdown'
            : 'text';
  const binary = ['pdf', 'docx', 'image'].includes(kind);
  const bytes = binary
    ? await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
        reader.onerror = () => reject(new Error('Could not read this attachment.'));
        reader.readAsDataURL(blob);
      })
    : undefined;
  return {
    id: url,
    name,
    kind,
    mimeType,
    bytes,
    text: binary ? undefined : await blob.text(),
    downloadAllowed: true,
  };
};
