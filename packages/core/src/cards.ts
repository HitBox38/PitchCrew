import type { FormAssessment, SubmissionAttempt } from './submissions.ts';
import type { ApplicationContext, PacketReviewEvidence } from './application-context.ts';
import { z } from 'zod';
import type { Packet, PacketChanges } from './packets.ts';
import type { SkillDelivery } from './skill-delivery.ts';
import type { ApplicationTracking } from './tracking.ts';
import type { JobDiscovery } from './job-sources.ts';
import type { DetectorAdvisory } from './detectors.ts';
import type { DocumentStyleSettings } from './document-styles.ts';
import { type CardState, type RoleId } from './states.ts';

export const cardInput = z.object({
  company: z.string().trim().min(1).max(100),
  title: z.string().trim().min(1).max(160),
  location: z.string().trim().max(120).default('Remote'),
  url: z
    .union([
      z.literal(''),
      z
        .url()
        .refine(
          (v) => ['https:', 'http:'].includes(new URL(v).protocol),
          'Use an HTTP or HTTPS URL',
        ),
    ])
    .default(''),
  salary: z.string().trim().max(100).default(''),
  description: z.string().trim().max(20000).default(''),
  /** Captured provider markup, never rendered or passed into application drafting. */
  sourceHtml: z.string().max(400000).optional(),
  tags: z.array(z.string().max(40)).max(10).default([]),
});
export type CardInput = z.infer<typeof cardInput>;
/** A short user-written learning note; agents can read lessons but never write them. */
export interface CardLesson {
  id: string;
  text: string;
  createdAt: string;
}
/** Advisory rating of the complete packet against one exact job brief. Event v27. */
interface PacketFit {
  score: number;
  reasons: string[];
  fitReasons: string[];
  packetDigest: string;
  contextRevision: string;
  runId: string;
  evaluatedAt: string;
}
export interface Card extends CardInput {
  documentStyle?: DocumentStyleSettings;
  documentStyleOffer?: { roleId: RoleId; createdAt: string; threadId?: string };
  packetFit?: PacketFit;
  applicationContext?: ApplicationContext;
  packetContextRevision?: string;
  packetReview?: PacketReviewEvidence;
  /** Writer's notes on the current packet's revision. Event v32. */
  packetChanges?: PacketChanges;
  /** Full instruction delivery for the current draft. Absent on untracked packets. Event v53. */
  packetSkills?: SkillDelivery[];
  /** User-requested external AI-text detector results bound to document digests. Event v33. */
  detectorAdvisories?: DetectorAdvisory[];
  /** Version 18 tombstone; retained in events and removed from current projections. */
  deletedAt?: string;
  tracking?: ApplicationTracking;
  /** User-only signal from -2 (strong miss) to +2 (strong win); absent means 0. Event v11. */
  weight?: number;
  /** User-only lessons, newest last. Event v11. */
  lessons?: CardLesson[];
  discovery?: JobDiscovery;
  statusEffectiveAt?: string;
  /**
   * The posting's `jobSourceRevision` when this card was saved. The board sets it on every card it
   * writes in the blob format (event v45); older and inline-format cards have none.
   */
  sourceRevision?: string;
  id: string;
  state: CardState;
  fit: number | null;
  owner: RoleId | null;
  packet: Packet | null;
  feedback: string[];
  createdAt: string;
  updatedAt: string;
  sample: boolean;
  formAssessments?: FormAssessment[];
  submissionAttempts?: SubmissionAttempt[];
}
