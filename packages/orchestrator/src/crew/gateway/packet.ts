import { type Card, packetSchema, readFieldQuery, resumeReviewPacketSchema } from '@pitchcrew/core';
import { z } from 'zod';
import { readField } from './read-pages.ts';
import { checkLayout, readProfile } from '@pitchcrew/packet';
import { inspectPacketDocuments } from '../../quality/documents.ts';
import type { CrewContext } from '../types.ts';
import { jobDocumentOptions } from '../document-styles.ts';

/** Scope comes from the authenticated run, never caller-controlled tool arguments. */
export const lintRunPacket = async (
  context: CrewContext,
  input: unknown,
  resumeOnly: boolean,
  cardId?: string,
  preview?: unknown,
) => {
  const { linePreview, cursor } = z
    .object({
      linePreview: (resumeOnly
        ? z.literal('resume')
        : z.enum(['resume', 'coverLetter'])
      ).optional(),
      cursor: readFieldQuery.shape.cursor,
    })
    .parse(preview ?? {});
  if (cursor && !linePreview) throw new Error('Choose a linePreview document to continue reading.');
  const packet = (resumeOnly ? resumeReviewPacketSchema : packetSchema).parse(input);
  const card = cardId ? context.board.get<Card>('card', cardId) : undefined;
  const sources = resumeOnly ? (['resume'] as const) : (['resume', 'coverLetter'] as const);
  const check = await context.packetRules.check(
    packet,
    await readProfile(context.directory),
    resumeOnly ? ['resume'] : undefined,
  );
  const { lines, ...layout } = await checkLayout(packet, {
    sources: [...sources],
    ...jobDocumentOptions(context.directory, card),
    linePreview,
  });
  return {
    scope: resumeOnly ? 'resume' : 'packet',
    problems: check.errors,
    warnings: check.warnings,
    findings: check.findings,
    documents: await inspectPacketDocuments(context.directory, packet, [...sources], card),
    layout,
    ...(linePreview && lines
      ? { linePreview: readField({ [linePreview]: lines }, linePreview, cursor) }
      : {}),
  };
};
