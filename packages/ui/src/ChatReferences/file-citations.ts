import { packetSourceNames, parseFileCitation } from '@pitchcrew/core/chat-citations';
import { packetExportFileName } from '@pitchcrew/core/packet-files';
import type { ReferenceCatalog } from './types.ts';
import type { ViewerFile } from '@/FileViewer/types.ts';
import { fileNotes } from '@/lib/document-findings.ts';

type CitationFile = ViewerFile & { needsApprovalDetail?: boolean };

export const citationFile = (url: string, catalog: ReferenceCatalog): CitationFile | undefined => {
  const target = parseFileCitation(url);
  if (!target || target.kind === 'attachment') return;
  const [id, name] = target.ids;
  if (target.kind === 'profile') {
    const file = catalog.profile?.find((file) => file.name === id);
    if (file)
      return {
        id: url,
        name: file.name,
        kind: 'markdown',
        mimeType: 'text/markdown',
        text: file.content,
        downloadAllowed: true,
      };
    return;
  }
  const approval = catalog.approvals?.find((approval) => approval.id === id);
  if (!approval) return;
  const downloadAllowed = approval.status === 'consumed' && !!approval.exportDirectory;
  const artifact = approval.artifacts?.find((file) => file.name === name);
  if (artifact)
    return {
      id: url,
      name: packetExportFileName(approval.packet.resume, artifact.name),
      kind: artifact.mimeType === 'application/pdf' ? 'pdf' : 'docx',
      mimeType: artifact.mimeType,
      bytes: artifact.bytes,
      needsApprovalDetail: approval.compact,
      text: approval.packet[artifact.source],
      downloadAllowed,
      findings: fileNotes(
        (
          approval.documentVerification?.find((report) => report.name === artifact.name) ??
          artifact.verification
        )?.findings,
      ),
    };
  const source = Object.entries(packetSourceNames).find(([, file]) => file === name)?.[0] as
    | keyof typeof packetSourceNames
    | undefined;
  if (source)
    return {
      id: url,
      name: packetExportFileName(approval.packet.resume, name!),
      kind: 'markdown',
      mimeType: 'text/markdown',
      text: approval.packet[source],
      downloadAllowed,
    };
};
