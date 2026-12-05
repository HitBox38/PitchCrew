import { describe, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Snapshot } from '@pitchcrew/core';
import { attentionItems, type AttentionKind } from '@/lib/attention.ts';
import {
  browserApproval,
  everyKind as fixtureKinds,
  everyKindRemote,
  now,
} from '@/lib/__tests__/attention-fixture.ts';
import type { DeskRecord } from '../types.ts';

// Static rendering has no router or store, so links render as anchors and the stores are stubs.
vi.mock('@tanstack/react-router', async () => {
  const { createElement: h } = await import('react');
  return {
    Link: ({ to, children, ...props }: { to: string; children?: ReactNode }) =>
      h('a', { href: to, ...props }, children),
    useNavigate: () => () => {},
  };
});
vi.mock('@/WorkspaceStore/index.ts', () => {
  const state = { setAdd: () => {}, action: async () => ({}), working: false, data: null };
  const useWorkspaceStore = (select: (value: typeof state) => unknown) => select(state);
  return {
    useWorkspaceStore: Object.assign(useWorkspaceStore, {
      getState: () => state,
      subscribe: () => () => {},
    }),
  };
});

const { NeedsYou } = await import('../components/NeedsYou.tsx');
const { NeedsBody } = await import('../components/NeedsBody/index.tsx');
const { bodies } = await import('../components/NeedsBody/bodies.ts');
const { DeskToolsContext } = await import('../hooks/useDeskTools.ts');
const { deskEntries, deskSections, nextOpenKey, openRow, tierGroups } =
  await import('../helpers.ts');
type Desk = import('../hooks/useDesk.ts').Desk;

/** Every kind, with a screenshot on the browser request. */
const everyKind = (): Snapshot => {
  const data = fixtureKinds();
  return {
    ...data,
    computerApprovals: [
      browserApproval('approval-1', {
        page: { ...data.computerApprovals[0]!.page, screenshot: '/9j/4AAQ' },
      }),
    ],
  };
};

const tools = {
  act: () => async () => ({}),
  openCard: () => {},
  lost: () => {},
  resolved: () => {},
};
const deskOf = (data: Snapshot, records: Record<string, DeskRecord> = {}) => {
  const entries = deskEntries(attentionItems(data), records, {});
  const closed = {
    openKey: null,
    armedAt: 0,
    visited: new Set<string>(),
    unfolded: new Set<never>(),
  };
  const desk = openRow(closed, nextOpenKey(entries), entries, 0);
  const sections = deskSections(tierGroups(entries));
  return { entries, sections, desk, fresh: 0, keys: () => {}, said: '', tools };
};
const render = (data: Snapshot, records?: Record<string, DeskRecord>) =>
  renderToStaticMarkup(
    createElement(NeedsYou, {
      desk: deskOf(data, records) as unknown as Desk,
      tray: { current: null },
      items: attentionItems(data),
      data,
      now,
    }),
  );

describe('The desk', () => {
  it('opens a browser request with its page, its end and no shortcut on a final submission', () => {
    const html = render(everyKind());
    const body = html.slice(html.indexOf('class="needs-open-body"'));
    expect(body).toContain('Waiting on this');
    expect(body).toMatch(/The request ends with the run, <time[^>]*>about \d/);
    expect(body).toContain('aria-label="Enlarge the captured page"');
    expect(body).toContain('Approve submission');
    expect(body).not.toContain('aria-keyshortcuts');
    expect(body).toContain('This approves one exact interaction on the reviewed page.');
    expect(body).toContain('>Details<');
  });
});

/** Each kind's first verb: what its open row decides or opens with. */
const firstVerbs: Record<AttentionKind, string> = {
  browser: 'Approve submission',
  connection: 'Review in Settings',
  'profile-recovery': 'Review on Profile',
  question: 'Answer and continue',
  failure: 'Retry',
  verify: 'Verify in job details',
  blocked: 'Open the conversation',
  packet: 'Approve packet',
  brief: 'Review and confirm',
  export: 'Choose formats in job details',
  tracking: 'Apply update',
  'role-proposal': 'Review change',
  'skill-proposal': 'Review skill',
  'instruction-update': 'Compare',
  'skill-update': 'Review update',
  'writing-suggestion': 'Apply suggestion',
  'profile-proposal': 'Review on Profile',
};

describe('Open rows', () => {
  it('has a body for every kind, each with its first verb', () => {
    expect(Object.keys(bodies).toSorted()).toEqual(Object.keys(firstVerbs).toSorted());
    const data = everyKind();
    const items = attentionItems(data, { remoteRequests: everyKindRemote });
    expect(items).toHaveLength(17);
    for (const item of items) {
      const html = renderToStaticMarkup(
        createElement(
          DeskToolsContext,
          { value: tools },
          createElement(NeedsBody, { item, data, open: true, armedAt: 0, focusWithin: false }),
        ),
      );
      expect(html, item.kind).toContain(firstVerbs[item.kind]);
    }
  });
});
