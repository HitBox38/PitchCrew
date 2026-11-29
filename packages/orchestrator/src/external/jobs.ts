import { saveReadJobLink } from '@pitchcrew/board';
import {
  canonicalJobUrl,
  cardInput,
  recognizeJobLink,
  type Card,
  type JobLinkProvenance,
  type JobLookupResult,
} from '@pitchcrew/core';
import { externalTools } from '@pitchcrew/mcp/external/tools';
import type { CrewContext } from '../crew/types.ts';

/** Bound the read separately from saving: a late response can never create a card. */
const readExternalJob = async (context: CrewContext, url: string): Promise<JobLookupResult> => {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      context.jobSources.lookup({ url }, controller.signal),
      new Promise<JobLookupResult>((resolve) => {
        timer = setTimeout(() => {
          resolve({
            status: 'failed',
            reason:
              'The job lookup timed out. Retry the link or supply the complete original posting text.',
          });
          controller.abort();
        }, 15_000);
      }),
    ]);
  } catch {
    return {
      status: 'failed',
      reason:
        'Could not read the posting. Retry the link or supply the complete original posting text.',
    };
  } finally {
    clearTimeout(timer);
  }
};

/** External link creation uses the same bounded lookup as the Add job form. */
export const createExternalJob = async (context: CrewContext, data: unknown) => {
  const input = externalTools.create_job.schema.parse(data);
  if (input.url) {
    const recognized = recognizeJobLink(input.url);
    const url = recognized.recognized ? recognized.link.url : input.url;
    if (
      !recognized.recognized &&
      /(^|\.)(comeet\.co|comeet\.com)$/.test(new URL(url).hostname) &&
      new URL(url).search
    )
      throw new Error('Use a hosted Comeet posting link without API tokens.');
    const duplicates = context.board
      .list<Card>('card')
      .filter(
        (card) =>
          canonicalJobUrl(card.url) === canonicalJobUrl(url) ||
          (recognized.recognized &&
            card.discovery?.provider === recognized.link.provider &&
            card.discovery.slug.toLowerCase() === recognized.link.board.toLowerCase() &&
            card.discovery.jobId.toLowerCase() === recognized.link.jobId.toLowerCase()),
      );
    if (duplicates.length)
      return {
        status: 'duplicate',
        duplicates: duplicates.map(({ id, state }) => ({ id, state })),
      };
    const result = await readExternalJob(context, input.url);
    let posting = { ...input, url };
    let provenance: JobLinkProvenance | undefined;
    if (result.status === 'found') {
      posting = { ...result.prefill, tags: input.tags };
      provenance = result.prefill.provenance;
    } else if (!input.company || !input.title || !input.description)
      return {
        status: 'needs_details',
        url,
        reason: result.reason,
        instruction:
          'Nothing was saved. Supply company, title and the full original job description copied verbatim into description. Preserve wording, order, paragraphs and bullets; do not summarize, rewrite, translate or truncate. If unreadable, ask the user to paste the complete posting text.',
      };
    const saved = saveReadJobLink(context.board, {
      input: cardInput.parse(posting),
      provenance,
      pastedUrl: input.url,
      actor: 'external-mcp',
    });
    if (!saved.card)
      return {
        status: 'duplicate',
        duplicates: saved.duplicates.map(({ id, state }) => ({ id, state })),
      };
    const { sourceHtml: _sourceHtml, ...card } = saved.card;
    return { card };
  }
  return { card: context.board.createCard(cardInput.parse(input), false, 'external-mcp') };
};
