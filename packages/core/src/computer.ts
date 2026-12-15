import type { NativeBrowserIdentity } from './native-browser.ts';
import type { FormControl } from './submissions.ts';
import { z } from 'zod';
import type { RoleId } from './states.ts';

/**
 * How often an agent's browser asks the user. `autonomous` (Autonomous preparation) needs task site
 * grants and recognized forms. `edits` (Accept edits) and `auto` (Auto) use action classes.
 * `full` (Full access) automatically approves every valid browser action.
 */
export const browserModeSchema = z.enum(['supervised', 'autonomous', 'edits', 'auto', 'full']);
export type BrowserMode = z.infer<typeof browserModeSchema>;
/** Modes whose automatic approvals need no task site grant. */
export type BrowserAccessMode = Extract<BrowserMode, 'edits' | 'auto' | 'full'>;
export interface BrowserSitePermission {
  id: string;
  roleId: RoleId;
  runId: string;
  taskId: string;
  origin: string;
  allowed: boolean;
  exploration?: boolean;
  createdAt: string;
}
export interface BrowserSessionInfo {
  native?: NativeBrowserIdentity;
  roleId: RoleId;
  runId: string | null;
  taskId: string;
  threadId: string | null;
  cardId: string | null;
  status: 'open' | 'closed';
  mode: BrowserMode;
  manual: boolean;
  allowedSites: string[];
  explorationSites?: string[];
  url: string;
  title: string;
}
export interface BrowserFrame {
  screenshot: string;
  width: number;
  height: number;
  url: string;
  title: string;
  warning?: string;
  dialog?: { type: string; message: string };
  /** Live-view page/viewport identity; never an action approval fingerprint. */
  generation?: number;
  status?: 'live' | 'fallback' | 'loading';
}
export const browserViewportSchema = z
  .object({
    width: z.number().int().min(240).max(2560),
    height: z.number().int().min(160).max(2160),
  })
  .strict();
export type BrowserViewport = z.infer<typeof browserViewportSchema>;
export const browserInputSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('click'),
      viewport: browserViewportSchema.optional(),
      generation: z.number().int().nonnegative().optional(),
      x: z.number().min(0).max(2560),
      y: z.number().min(0).max(2160),
    })
    .strict(),
  z
    .object({
      kind: z.literal('scroll'),
      deltaX: z.number().min(-2000).max(2000),
      deltaY: z.number().min(-2000).max(2000),
    })
    .strict(),
  z.object({ kind: z.literal('text'), text: z.string().max(12000) }).strict(),
  z
    .object({
      kind: z.literal('key'),
      key: z.enum([
        'Tab',
        'Shift+Tab',
        'Enter',
        'Escape',
        'Space',
        'Backspace',
        'Delete',
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'ArrowDown',
        'Home',
        'End',
        'ControlOrMeta+A',
      ]),
    })
    .strict(),
  z.object({ kind: z.literal('navigate'), url: z.url().max(2000) }).strict(),
  z
    .object({
      kind: z.literal('dialog'),
      decision: z.enum(['accept', 'dismiss']),
      text: z.string().max(2000).optional(),
    })
    .strict(),
]);
export type BrowserInput = z.infer<typeof browserInputSchema>;

const frame = z.string().trim().min(1).max(500).optional();
const submission = {
  purpose: z.literal('submission').optional(),
  exportApprovalId: z.uuid().optional(),
};
const selector = z.string().trim().min(1).max(500);
export const browserActionSchema = z.discriminatedUnion('kind', [
  z
    .object({
      tabId: z.string().min(1).max(100).optional(),
      kind: z.literal('dialog'),
      decision: z.enum(['accept', 'dismiss']),
      submissionAttemptId: z.uuid().optional(),
    })
    .strict(),
  z
    .object({
      tabId: z.string().min(1).max(100).optional(),
      kind: z.literal('navigate'),
      url: z
        .url()
        .max(2000)
        .refine((v) => {
          const url = new URL(v);
          return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
        }, 'Use an HTTP(S) URL without credentials.'),
    })
    .strict(),
  z
    .object({
      tabId: z.string().min(1).max(100).optional(),
      kind: z.literal('click'),
      selector,
      frame,
      ...submission,
    })
    .strict(),
  z
    .object({
      tabId: z.string().min(1).max(100).optional(),
      kind: z.literal('hover'),
      selector,
      frame,
    })
    .strict(),
  z
    .object({
      tabId: z.string().min(1).max(100).optional(),
      kind: z.literal('scroll'),
      selector,
      frame,
      deltaX: z.number().min(-4000).max(4000).default(0),
      deltaY: z.number().min(-4000).max(4000),
    })
    .strict(),
  z
    .object({
      tabId: z.string().min(1).max(100).optional(),
      kind: z.literal('drag'),
      selector,
      targetSelector: selector,
      frame,
      ...submission,
    })
    .strict(),

  z
    .object({
      tabId: z.string().min(1).max(100).optional(),
      kind: z.literal('fill'),
      selector,
      frame,
      value: z.string().max(12000),
    })
    .strict(),
  z
    .object({
      tabId: z.string().min(1).max(100).optional(),
      kind: z.literal('select'),
      selector,
      frame,
      value: z.string().max(500),
    })
    .strict(),
  z
    .object({
      tabId: z.string().min(1).max(100).optional(),
      kind: z.literal('press'),
      frame,
      ...submission,
      selector,
      key: z.enum([
        'Tab',
        'Shift+Tab',
        'Enter',
        'Escape',
        'Space',
        'ArrowDown',
        'ArrowUp',
        'ArrowLeft',
        'ArrowRight',
        'Home',
        'End',
        'PageDown',
        'PageUp',
      ]),
    })
    .strict(),
  z
    .object({
      tabId: z.string().min(1).max(100).optional(),
      kind: z.literal('upload'),
      frame,
      selector,
      exportApprovalId: z.uuid(),
      file: z.enum([
        'resume.md',
        'cover_letter.md',
        'form_answers.md',
        'note.md',
        'resume.pdf',
        'resume.docx',
        'cover_letter.pdf',
        'cover_letter.docx',
      ]),
    })
    .strict(),
]);
export type BrowserAction = z.infer<typeof browserActionSchema>;
export const browserWaitSchema = z
  .object({
    tabId: z.string().min(1).max(100).optional(),
    text: z.string().min(1).max(2000).optional(),
    urlIncludes: z.string().min(1).max(2000).optional(),
    selector: z.string().min(1).max(500).optional(),
    frame: z.string().min(1).max(500).optional(),
    timeoutMs: z.number().int().min(100).max(30000).default(15000),
  })
  .strict()
  .refine(
    (value) => !!(value.text || value.urlIncludes || value.selector),
    'Provide text, urlIncludes or selector.',
  );
export type BrowserWait = z.infer<typeof browserWaitSchema>;
export const manualControlWaitSchema = z.strictObject({
  manualControl: z.literal(true),
  timeoutMs: browserWaitSchema.shape.timeoutMs,
});
export interface BrowserElement {
  ref: string;
  tag: string;
  name: string;
  frame?: string;
}
export interface BrowserDiagnostics {
  console: { level: string; message: string }[];
  requests: { url: string; method: string; status: number | null; resourceType: string }[];
}
export interface BrowserSnapshot {
  diagnostics?: BrowserDiagnostics;
  elements?: BrowserElement[];
  viewport?: BrowserViewport;
  url: string;
  title: string;
  text: string;
  screenshot: string;
  digest: string;
  controls?: FormControl[];
  dialog?: { type: string; message: string };
  uninspected?: string[];
}
export interface ComputerApproval {
  /** Workspace summaries retain the action label and list the evidence available on demand. */
  compact?: true;
  evidenceFiles?: (
    | 'captured-page.jpg'
    | 'captured-page.txt'
    | 'upload-preview.txt'
    | 'upload-content.txt'
  )[];
  id: string;
  runId: string;
  roleId: RoleId;
  cardId: string | null;
  action: BrowserAction;
  reason: string;
  /**
   * The server allowed this exact action without asking: under the user's browser `mode` when it
   * is set, otherwise under a task site grant and the recognized-form rules.
   */
  automatic?: boolean;
  /**
   * The user's browser mode that let the server allow this exact action without asking. Absent on
   * automatic records from task site grants (Autonomous preparation) and on user decisions.
   */
  mode?: BrowserAccessMode;
  uploadContent?: string;
  uploadDigest?: string;
  uploadMimeType?: string;
  uploadPreview?: string;
  page: BrowserSnapshot;
  digest: string;
  status: 'pending' | 'approved' | 'rejected' | 'consumed' | 'failed';
  error: string;
  createdAt: string;
  decidedAt: string | null;
}
