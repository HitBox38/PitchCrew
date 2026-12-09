import { prepareVerifiedArtifacts } from '@pitchcrew/packet';
import type { Card, Packet } from '@pitchcrew/core';
import { jobDocumentOptions } from '../crew/document-styles.ts';
import { documentStyleRequirements } from '../crew/document-style-requirements.ts';

export const inspectPacketDocuments = async (
  directory: string,
  packet: Packet,
  sources: ('resume' | 'coverLetter')[] = ['resume', 'coverLetter'],
  card?: Card,
) => {
  const options = jobDocumentOptions(directory, card);
  const { reports } = await prepareVerifiedArtifacts(packet, ['pdf'], 'formatted', {
    ...options,
    sources,
  });
  for (const source of sources) {
    const name = source === 'resume' ? 'resume.pdf' : 'cover_letter.pdf';
    if (
      (!card || !documentStyleRequirements(card).pdfRequired) &&
      reports.find((r) => r.name === name)?.status === 'blocked'
    ) {
      const fallback = await prepareVerifiedArtifacts(packet, ['docx'], 'formatted', {
        sources: [source],
        fonts: options.fonts,
      });
      reports.push(...fallback.reports);
    }
  }
  const errors: string[] = [];
  const warnings: string[] = [];
  const repairable: string[] = [];
  for (const source of sources) {
    const name = source === 'resume' ? 'resume' : 'cover_letter';
    const files = reports.filter((r) => r.name.startsWith(`${name}.`));
    const valid = files.some((r) => r.status === 'verified');
    for (const report of files)
      for (const finding of report.findings) {
        // Installed fonts are the user's to fix; the font note stays on the file itself.
        if (finding.check === 'font') continue;
        const message = `${report.name}${finding.page ? ` page ${finding.page}` : ''}: ${finding.message}`;
        if (!valid && finding.severity === 'error') errors.push(message);
        else warnings.push(message);
        if (
          report.name.endsWith('.pdf') &&
          report.status === 'verified' &&
          finding.check === 'layout'
        )
          repairable.push(message);
      }
  }
  return { reports, errors, warnings, repairable };
};
