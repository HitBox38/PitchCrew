import type { DeepReview } from '@pitchcrew/core';
import { reviewPerspectives } from '@pitchcrew/core/deep-review-labels';
export const deepReviewSummaryHeading = '**Deep resume review:**';
export const reviewSummaryMessage = (report: DeepReview) => {
  const assessment = report.after ?? report.before;
  const lines = [`${deepReviewSummaryHeading} ${report.summary}`];
  if (assessment) {
    lines.push(
      ...assessment.perspectives.map(
        (p) => `- ${reviewPerspectives[p.perspective]}: ${p.verdict} — ${p.rationale}`,
      ),
    );
    const findings = (report.before ?? assessment).findings.slice(0, 5);
    if (findings.length)
      lines.push(
        '\n**Initial priority findings**',
        ...findings.map(
          (f, i) =>
            `${i + 1}. ${f.severity === 'blocking' ? 'Blocker' : 'Suggestion'}: ${f.reason}`,
        ),
      );
    const before = report.before?.perspectives.find((p) => p.perspective === 'screen')?.verdict;
    const after = report.after?.perspectives.find((p) => p.perspective === 'screen')?.verdict;
    if (before || after)
      lines.push(
        `\nHeuristic screen: ${before ?? 'incomplete'} → ${after ?? 'incomplete'} (not an ATS test).`,
      );
  }
  lines.push(
    '\nOpen this job’s Deep reviews section for the full report and before/after resume. Export requires your approval. Browser submission follows the selected browser mode.',
  );
  return lines.join('\n');
};
