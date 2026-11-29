import type { Approval, Snapshot } from '@pitchcrew/core';
import { AttachmentList } from '@/FileViewer/components/AttachmentList.tsx';
import { attachmentFiles } from '@/FileViewer/attachments.ts';
import { packetChecks } from '@/Decisions/helpers.ts';
import { DocumentFindings } from './DocumentFindings.tsx';
import { NeededFiles } from './NeededFiles.tsx';
import { HandoffSummary } from './PacketHandoff.tsx';
import { PacketExport } from './PacketExport.tsx';
import { packetHandoff } from '../handoff.ts';
import { packetNeedsAction, resumePageWarning } from '../helpers.ts';
import { ExportHandoff } from './ExportHandoff.tsx';
import { DetectorChecks } from '@/DetectorChecks/index.tsx';

const filesNote = {
  pending: 'Exactly what you’re approving',
  approved: 'Exactly what you approved',
  consumed: 'Exactly what you approved',
  rejected: 'Exactly what was reviewed',
} as const;

/** Everything the user approves: the Reviewer's view, the exact frozen files and the export. */
export const PacketDetails = ({
  approval,
  data,
  artifactPages,
}: {
  approval: Approval;
  data: Snapshot;
  artifactPages: Snapshot['artifactPages'];
}) => {
  const card = data.cards.find((item) => item.id === approval.cardId);
  const warning = resumePageWarning(approval.artifacts ?? [], artifactPages);
  return (
    <div className="packet-details">
      <ExportHandoff
        approval={approval}
        company={card?.company ?? 'the employer'}
        current={packetNeedsAction(approval, data.cards)}
      />
      <HandoffSummary
        handoff={packetHandoff(approval, data)}
        checks={packetChecks(approval, card)}
      />
      {warning ? <p className="packet-warning">{warning}</p> : null}
      {card ? <DetectorChecks card={card} canAct={approval.status === 'pending'} /> : null}
      <section className="packet-section" aria-label="Files">
        <h3 className="packet-section-heading">
          Files <span>{filesNote[approval.status]}</span>
        </h3>
        <AttachmentList
          files={attachmentFiles(
            { kind: 'packet', key: `packet:${approval.id}`, approval },
            artifactPages,
          )}
        />
        <DocumentFindings approval={approval} />
      </section>
      {card ? <NeededFiles approval={approval} card={card} /> : null}
      <PacketExport approval={approval} />
      {card ? null : (
        <p className="quiet">
          This job is no longer on the board. Its reviewed attachments remain available.
        </p>
      )}
    </div>
  );
};
