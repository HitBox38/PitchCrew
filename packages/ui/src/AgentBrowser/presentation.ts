import type { BrowserSessionInfo, Run } from '@pitchcrew/core';
import type { BrowserPanelView } from './layout.ts';

export type BrowserControlAction = {
  action: 'take' | 'release';
  icon: 'bot' | 'hand';
  shown: string;
  variant: 'outline' | 'secondary';
  title: string;
  compactAttr: true | undefined;
  nudgedAttr: true | undefined;
};

/** Derives the single handoff control button shown in the browser tray, or null when unneeded. */
export const browserControlAction = ({
  session,
  roleName,
  leaseId,
  implicit,
  compact,
  nudged,
}: {
  session: BrowserSessionInfo | undefined;
  roleName?: string;
  leaseId?: string;
  implicit: boolean;
  compact: boolean;
  nudged: boolean;
}): BrowserControlAction | null => {
  if (session?.status !== 'open') return null;
  const name = roleName ?? 'the agent';
  const compactAttr = compact || undefined;
  const nudgedAttr = nudged || undefined;
  if (leaseId) {
    if (implicit && !session.runId) return null;
    return {
      action: 'release',
      icon: 'bot',
      shown: 'Return to agent',
      variant: 'secondary',
      title: `Give the page back to ${name}.`,
      compactAttr,
      nudgedAttr,
    };
  }
  if (session.manual) {
    return {
      action: 'take',
      icon: 'hand',
      shown: 'Recover control',
      variant: 'secondary',
      title: `Take control back, then return it to ${name}.`,
      compactAttr,
      nudgedAttr,
    };
  }
  if (!session.runId) return null;
  // Beside a request the short form fits the line; the shown words are also the accessible name.
  return {
    action: 'take',
    icon: 'hand',
    shown: compact ? 'Take over' : 'Take control',
    variant: 'outline',
    title: `Use the page yourself. ${name} pauses until you return it.`,
    compactAttr,
    nudgedAttr,
  };
};

/** Run states in the panel's words; the chip says Idle for no run. */
const runStateLabels: Record<string, string> = {
  running: 'Working',
  completed: 'Done',
  failed: 'Failed',
  cancelled: 'Stopped',
  waiting: 'Waiting for your answer',
  interrupted: 'Interrupted',
  queued: 'Queued',
};

const browserRunStateLabel = (run: Run | undefined, approving: boolean, held: boolean) => {
  if (approving) return 'Needs your OK';
  if (held) return 'Paused · you have control';
  if (!run) return 'Idle';
  if (run.status === 'running') return 'Working';
  return runStateLabels[run.status];
};

/** Presentation state for the expanded column's run heading. */
export const browserRunHeadingState = (run: Run | undefined, approving: boolean, held: boolean) => {
  const active = run?.status === 'running';
  const beadStatus: Run['status'] | 'waiting' | null = run
    ? approving || held
      ? 'waiting'
      : run.status
    : null;
  return {
    active,
    beadStatus,
    stateClassName: active ? 'sr-only' : 'browser-run-state',
    stateLabel: browserRunStateLabel(run, approving, held),
    durationRun: run && !approving && !held ? run : null,
    stopRunId: active && run ? run.id : null,
  };
};

const clayPlaceholderHeading = (loading: boolean, opened: boolean) => {
  if (loading) return opened ? 'Connecting to the browser…' : 'Opening the browser…';
  return opened ? 'New tab' : 'Browser not open';
};

const clayPlaceholderBody = (loading: boolean, opened: boolean, manual: boolean, name?: string) => {
  if (loading) {
    const owner = name ? `${name}’s` : 'This agent’s';
    return `${owner} browser keeps its own sign-ins, separate from yours and from the other agents.`;
  }
  if (manual) return 'Type an address or a search above.';
  const agent = name ?? 'your agent';
  if (opened) {
    return `Ask ${agent} to open a page, or take control and browse yourself. Sign-ins in this browser are kept.`;
  }
  return `Ask ${agent} to browse, or open the browser and browse yourself. Sign-ins in this browser are kept.`;
};

/** Presentation state for the empty and opening browser placeholder. */
export const clayBrowserPlaceholderState = ({
  loading,
  opened,
  manual,
  name,
}: {
  loading: boolean;
  opened: boolean;
  manual: boolean;
  name?: string;
}) => ({
  raisedAttr: loading || undefined,
  headingRole: loading ? ('status' as const) : undefined,
  heading: clayPlaceholderHeading(loading, opened),
  body: clayPlaceholderBody(loading, opened, manual, name),
  action:
    !loading && !(opened && manual)
      ? {
          icon: opened ? ('hand' as const) : ('globe' as const),
          variant: opened ? ('outline' as const) : ('default' as const),
          label: opened ? 'Take control' : 'Open browser',
        }
      : null,
});

export const isIdleBrowserSession = (session: BrowserSessionInfo | undefined) =>
  session?.status === 'open' && !session.runId && !session.manual;

export const heldBrowserRunIds = (
  sessions: readonly BrowserSessionInfo[],
  session: BrowserSessionInfo | undefined,
  leaseId?: string,
) =>
  sessions.flatMap((item) =>
    item.runId && (item.manual || (item === session && leaseId)) ? [item.runId] : [],
  );

export const isBrowserSessionOpen = (open: boolean, session: BrowserSessionInfo | undefined) =>
  open && session?.status === 'open';

export const isPanelBesideChat = (open: boolean, available: boolean, narrow: boolean) =>
  open && available && !narrow;

export const isLiveBrowserStream = (
  enabled: boolean,
  native: { active: boolean; pending: boolean },
  view: BrowserPanelView,
) => enabled && !native.active && !native.pending && view === 'browser';

export const firstBrowserError = (...errors: (string | undefined)[]) =>
  errors.find((message) => Boolean(message)) ?? '';

export const activeNativeBrowser = <T extends { active: boolean; state: unknown }>(
  native: T,
  view: BrowserPanelView,
) => (native.active && native.state && view === 'browser' ? native : undefined);
