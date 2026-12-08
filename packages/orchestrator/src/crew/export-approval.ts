import { assertReviewedContext, digestPacket, exportApprovalRequest } from '@pitchcrew/board';
import type { Approval, ArtifactLayout, Card } from '@pitchcrew/core';
import { prepareVerifiedArtifacts } from '@pitchcrew/packet';
import type { CrewContext } from './types.ts';
import { jobDocumentOptions, pdfPreviewKey, renderJobPdf } from './document-styles.ts';
import { documentStyleRequirements } from './document-style-requirements.ts';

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
  const options = jobDocumentOptions(context.directory, card);
  const requirements = documentStyleRequirements(card);
  if (requirements.pdfRequired && !formats.includes('pdf'))
    throw new Error('The employer requires a PDF. Select PDF for export approval.');
  if (formats.includes('docx') && !requirements.docxSources.length)
    throw new Error('The employer does not accept Word for these documents. Select PDF.');
  const pdf = formats.includes('pdf')
    ? await renderJobPdf(context, card, card.packet, options, layout)
    : null;
  const word = formats.includes('docx')
    ? await prepareVerifiedArtifacts(card.packet, ['docx'], layout, {
        ...options,
        sources: requirements.docxSources,
      })
    : null;
  const rendered = [...new Set(formats)].flatMap((format) => {
    const result = format === 'pdf' ? pdf : word;
    return result ? [result] : [];
  });
  const artifacts = rendered.flatMap((result) => result.artifacts);
  const reports = rendered.flatMap((result) => result.reports);
  const current = context.board.get<Card>('card', card.id);
  if (context.board.hasActiveRun(card.id))
    throw new Error('Application work started during verification. Retry after it finishes.');
  if (assertReviewedContext(current).revision !== contextRevision)
    throw new Error('Application context changed during rendering.');
  if (!current.packet || digestPacket(card.id, current.packet) !== digest)
    throw new Error('Packet changed during rendering.');
  if (
    pdfPreviewKey(card, options) !==
    pdfPreviewKey(current, jobDocumentOptions(context.directory, current))
  )
    throw new Error('PDF style or paper changed during rendering. Request approval again.');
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
  if (
    (formats.length && !artifacts.length) ||
    ((card.documentStyle || requirements.pdfRequired || requirements.onePageResume) &&
      pdf?.reports.some((report) => report.status === 'blocked')) ||
    (requirements.onePageResume &&
      word?.reports.some((report) => report.name === 'resume.docx' && report.status === 'blocked'))
  )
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
