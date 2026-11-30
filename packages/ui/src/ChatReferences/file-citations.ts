import { packetSourceNames, parseFileCitation } from '@pitchcrew/core/chat-citations';
import { packetExportFileName } from '@pitchcrew/core/packet-files';
import type { ReferenceCatalog } from './types.ts';
import type { ViewerFile } from '@/FileViewer/types.ts';
import { packetArtifactFile } from '@/FileViewer/attachments.ts';

export const citationFile = (url: string, catalog: ReferenceCatalog): ViewerFile | undefined => {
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
  if (artifact) return { ...packetArtifactFile(approval, artifact), id: url };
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
