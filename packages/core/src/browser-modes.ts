import type { BrowserAccessMode, BrowserMode } from './computer.ts';

/**
 * Browser permission modes in Pitchcrew's own words, from most to least supervised. Types only, so
 * the renderer can import it; the agent gateway uses the same words to tell agents their mode.
 */
export const browserModeOrder = [
  'supervised',
  'autonomous',
  'edits',
  'auto',
  'full',
] as const satisfies readonly BrowserMode[];

export const browserModeLabels: Record<BrowserMode, string> = {
  supervised: 'Supervised',
  autonomous: 'Autonomous preparation',
  edits: 'Accept edits',
  auto: 'Auto',
  full: 'Full access',
};

/** For tight chips; the full label stays in titles and menus. */
export const browserModeShortLabels: Record<BrowserMode, string> = {
  ...browserModeLabels,
  autonomous: 'Autonomous',
};

/** One sentence each: what the agent does on its own and what still asks. */
export const browserModeSummaries: Record<BrowserMode, string> = {
  supervised: 'Every browser action asks for your approval.',
  autonomous:
    'On sites you allow for the task, browses and prepares recognized application forms. Everything else asks.',
  edits:
    'Browses pages and fills in forms on its own. Buttons, links, keys, dialogs, agreeing to terms and sending ask first.',
  auto: 'Browses, fills in forms and handles routine clicks and keys on its own. Asks before what looks like it could send, submit, delete, buy or change an account.',
  full: 'Handles browser actions on its own, including sending, posting and submitting applications.',
};

/** Shared help text beside the mode summaries. */
export const browserModeLimits =
  'The other modes ask before marked submissions and sending Pitchcrew detects. Detection is best effort. Scheduled routines and requests from other apps stay supervised. Password entry is manual. Agents browse public sites and upload only approved packet files.';

export const isBrowserAccessMode = (mode: BrowserMode | undefined): mode is BrowserAccessMode =>
  mode === 'edits' || mode === 'auto' || mode === 'full';

/** Modes in which the server may approve actions without asking: shown with the automatic tray. */
export const browserModeActsAlone = (mode: BrowserMode | undefined) =>
  mode === 'autonomous' || isBrowserAccessMode(mode);
