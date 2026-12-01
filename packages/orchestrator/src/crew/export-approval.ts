import { assertReviewedContext, digestPacket, exportApprovalRequest } from '@pitchcrew/board';
import type { Approval, ArtifactLayout, Card } from '@pitchcrew/core';
import { prepareVerifiedArtifacts, systemFonts } from '@pitchcrew/packet';
import { join } from 'node:path';
import type { CrewContext } from './types.ts';

export const requestExportApproval = async (
  context: Pick<CrewContext, 'board' | 'directory'>,
  card: Card,
  formats: ('pdf' | 'docx')[],
  layout: ArtifactLayout,
  authorizeReviewer?: () => string,
) => {
  if (context.board.hasActiveRun(card.id))
    throw new Error('Wait for application work to finish before requesting export approval.');
  const contextRevision = assertReviewedContext(card).revision;
  if (
    !card.packet ||
    (card.state !== 'agreed' && !(authorizeReviewer && card.state === 'awaiting_approval'))
  )
    throw new Error('A reviewed packet is required.');
  const digest = digestPacket(card.id, card.packet);
  const { artifacts, reports } = await prepareVerifiedArtifacts(
    card.packet,
    [...new Set(formats)],
    layout,
    { fonts: systemFonts({ folders: [join(context.directory, 'fonts')] }) },
  );
  const current = context.board.get<Card>('card', card.id);
  if (context.board.hasActiveRun(card.id))
    throw new Error('Application work started during verification. Retry after it finishes.');
  if (assertReviewedContext(current).revision !== contextRevision)
    throw new Error('Application context changed during rendering.');
  if (!current.packet || digestPacket(card.id, current.packet) !== digest)
    throw new Error('Packet changed during rendering.');
  const actor = authorizeReviewer?.() ?? 'user';
  if (authorizeReviewer) {
    const existing = exportApprovalRequest(context.board, current);
    if (existing) return context.board.get<Approval>('approval', existing.id);
    if (current.updatedAt !== card.updatedAt || current.state !== card.state)
      throw new Error(
        'The job changed during verification. Check its current approval before retrying.',
      );
  } else if (current.state !== 'agreed') {
    throw new Error('A reviewed packet is required.');
  }
  if (formats.length && !artifacts.length)
    throw new Error(
      reports
        .flatMap((report) =>
          report.findings
            .filter((finding) => finding.severity === 'error')
            .map((finding) => `${report.name}: ${finding.message}`),
        )
        .join('\n'),
    );
  return context.board.requestApproval(card.id, artifacts, reports, actor);
};
