import { saveApplicationContext } from '@pitchcrew/board';
import { extractedJobSchema, type Card } from '@pitchcrew/core';
import { z } from 'zod';
import { applicationSource } from './source.ts';

export const applicationConfirmationInput = z
  .object({
    sourceRevision: z.string().length(64),
    expectedRevision: z.string().length(64).nullable(),
    context: extractedJobSchema,
  })
  .strict();

export const confirmApplicationContext = (
  board: Parameters<typeof saveApplicationContext>[0],
  cardId: string,
  input: z.infer<typeof applicationConfirmationInput>,
) => {
  const card = board.get<Card>('card', cardId);
  const hidden = applicationSource(card).flagged;
  const references = [
    input.context.brief.companyContext,
    ...input.context.brief.responsibilities,
    ...input.context.brief.qualifications,
    ...input.context.brief.constraints,
    ...input.context.requirements.map((r) => r.question),
  ]
    .join('\n')
    .toLowerCase()
    .replace(/\s+/g, ' ');
  for (const item of hidden) {
    if (
      !input.context.flagged.some((flag) => flag.text === item.text && flag.reason === item.reason)
    )
      throw new Error('Excluded source text changed. Reload and review the complete brief.');
    if (references.includes(item.text.toLowerCase().replace(/\s+/g, ' ')))
      throw new Error(
        'Excluded hidden source text cannot become an application requirement or brief instruction.',
      );
  }
  return saveApplicationContext(
    board,
    cardId,
    input.sourceRevision,
    input.expectedRevision,
    input.context,
    true,
  );
};
