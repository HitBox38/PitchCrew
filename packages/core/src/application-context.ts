import { z } from 'zod';
import type { Card } from './cards.ts';
import {
  applicationFormSchema,
  formHasQuestion,
  formHasUngroupedQuestion,
} from './application-form.ts';
import type { PacketReviewSummary } from './packets.ts';
export const missingPersonalAnswers = (context: ApplicationContext) => {
  return context.requirements.filter((r) => r.required && r.personal && !r.answer.trim());
};
/** True when the confirmed brief has a personal requirement or uniquely labeled assessed form question to attach an answer to. */
export const hasAttachableFormQuestions = (context: ApplicationContext) =>
  context.requirements.some((r) => r.personal) ||
  (context.form?.status === 'inspected' &&
    context.form.fields.some((field) => formHasQuestion(context.form, field.label)));
/** True when an answer to this exact label belongs to the confirmed form, even if its choices are ungrouped. */
export const bindsFormQuestion = (context: ApplicationContext, question: string) =>
  formHasQuestion(context.form, question) ||
  (formHasUngroupedQuestion(context.form, question) &&
    !context.requirements.some((r) => r.personal && r.question === question));

/** Allowlisted application reference data; never include flagged excerpts or source descriptions. */
export const draftingCard = (card: Card, purpose = 'application-review'): Card => {
  const context = card.applicationContext;
  const packet =
    purpose === 'application-review' ||
    purpose === 'packet-evaluation' ||
    (purpose === 'application-draft' && card.packetContextRevision === context?.revision)
      ? card.packet
      : null;
  return {
    id: card.id,
    company: card.company,
    title: card.title,
    location: card.location,
    salary: card.salary,
    url: card.url,
    tags: [...card.tags],
    description: '',
    state: card.state,
    fit: null,
    owner: card.owner,
    packet,
    // Revision findings travel with the current draft, never fit feedback or a stale packet.
    // Reviewer still starts independently without inheriting the previous verdict.
    feedback: purpose === 'application-draft' && context && packet ? [...card.feedback] : [],
    createdAt: card.createdAt,
    updatedAt: card.updatedAt,
    sample: card.sample,
    packetContextRevision: card.packetContextRevision,
    ...(context
      ? {
          applicationContext: {
            brief: context.brief,
            requirements: context.requirements,
            ...(context.form ? { form: context.form } : {}),
            flagged: [],
            sourceRevision: context.sourceRevision,
            revision: context.revision,
            visibility: context.visibility,
            createdAt: context.createdAt,
            confirmedAt: context.confirmedAt,
            confirmedRevision: context.confirmedRevision,
            provenance: context.provenance,
          },
        }
      : {}),
  };
};

const lines = z.array(z.string().trim().min(1).max(1500)).max(30);
const jobBriefSchema = z
  .object({
    companyContext: z.string().trim().max(3000),
    responsibilities: lines,
    qualifications: lines,
    constraints: lines,
  })
  .strict();
const applicationRequirementSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{1,80}$/),
    question: z.string().trim().min(1).max(2000),
    required: z.boolean(),
    personal: z.boolean(),
    answer: z.string().trim().max(8000).default(''),
  })
  .strict();
export const extractedJobSchema = z
  .object({
    form: applicationFormSchema.optional(),
    brief: jobBriefSchema,
    requirements: z.array(applicationRequirementSchema).max(40),
    flagged: z
      .array(
        z
          .object({
            text: z.string().max(2000),
            reason: z.string().max(1000),
          })
          .strict(),
      )
      .max(60),
  })
  .strict()
  .refine(
    (value) => new Set(value.requirements.map((r) => r.id)).size === value.requirements.length,
    'Requirement IDs must be unique.',
  );
export type ExtractedJob = z.infer<typeof extractedJobSchema>;
export interface ApplicationContext extends ExtractedJob {
  sourceRevision: string;
  revision: string;
  visibility: 'unknown';
  createdAt: string;
  confirmedAt?: string;
  confirmedRevision?: string;
  provenance: 'extraction' | 'user';
}
export interface PacketReviewEvidence {
  contextRevision: string;
  packetDigest: string;
  runId: string;
  reviewedAt: string;
  /** Reviewer's summary for the user; absent on reviews recorded before event v32. */
  summary?: PacketReviewSummary;
}
