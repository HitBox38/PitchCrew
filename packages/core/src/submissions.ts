import { z } from 'zod';
import type { BrowserSnapshot } from './computer.ts';
import type { RoleId } from './states.ts';
import type { FormControlEvidence } from './form-constraints.ts';

export interface FormControl extends FormControlEvidence {
  selector: string;
  frame?: string;
  label: string;
  type: string;
  required: boolean;
  visible: boolean;
  disabled: boolean;
  accept: string;
  options: string[];
  maxLength?: number;
  /** Live ARIA choice states; not personal answers or confirmed requirements. */
  checked?: boolean | 'mixed';
  pressed?: boolean | 'mixed';
}
// The confirmed application form can retain up to 1,000 fields across the whole page.
export const maxFormControls = 1000;
export const formAssessmentInput = z
  .object({
    fields: z
      .array(
        z
          .object({
            selector: z.string().min(1).max(500),
            frame: z.string().max(500).optional(),
            condition: z.string().max(1000).default(''),
            missingAnswer: z.string().max(2000).default(''),
          })
          .strict(),
      )
      .max(maxFormControls),
    blockers: z.array(z.string().max(1000)).max(30).default([]),
    uninspected: z.array(z.string().max(1000)).max(30).default([]),
  })
  .strict();
export interface FormAssessment {
  id: string;
  cardId: string;
  roleId: RoleId;
  runId: string;
  page: Omit<BrowserSnapshot, 'screenshot'>;
  fields: (FormControl & { condition: string; missingAnswer: string; assessed: boolean })[];
  blockers: string[];
  uninspected: string[];
  createdAt: string;
}
export interface SubmissionAttempt {
  id: string;
  cardId: string;
  runId: string;
  roleId: RoleId;
  computerApprovalId: string;
  exportApprovalId: string;
  packetDigest: string;
  status: 'uncertain' | 'confirmed' | 'not_submitted';
  before: Omit<BrowserSnapshot, 'screenshot'>;
  confirmation?: Omit<BrowserSnapshot, 'screenshot'>;
  evidence?: string;
  externalConfirmation?: { url: string; evidence: string; verifiedAt: string; provenance: 'user' };
  createdAt: string;
  resolvedAt?: string;
  dialogApprovalIds?: string[];
}

export const submissionAttemptQuery = z
  .object({
    cardId: z.uuid().optional(),
    offset: z.number().int().min(0).max(100000).default(0),
    limit: z.number().int().min(1).max(50).default(20),
  })
  .strict();

/** Read-only preflight metadata. Browser evidence and approval payloads stay private. */
export interface SubmissionAttemptSummary {
  id: string;
  cardId: string;
  runId: string;
  roleId: RoleId;
  status: SubmissionAttempt['status'];
  createdAt: string;
  resolvedAt: string | null;
  confirmation: { browserCaptured: boolean; externalVerifiedAt: string | null };
}

export interface SubmissionAttemptHistory {
  cardId: string;
  attempts: SubmissionAttemptSummary[];
  total: number;
  nextOffset: number | null;
  hasUncertainAttempts: boolean;
}
