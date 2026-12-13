import { createElement, useRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Card, Snapshot } from '@pitchcrew/core';
import type {
  AddOpportunityModel,
  AddOpportunityProps,
} from '@/components/AddOpportunity/types.ts';
import type { CardDetailsContentProps, CardDetailsModel } from '@/components/CardDetails/types.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { ActionRefreshError } from '@/WorkspaceStore/action-errors.ts';
import { JobEditor } from '../jobs/JobEditor.tsx';
import { Inspector } from '../jobs/Inspector.tsx';

const action = vi.fn();
const navigate = vi.fn();
const inspect = vi.fn();
const close = vi.fn();
const proceed = vi.fn();
const reset = vi.fn();
const setToast = vi.fn();
const card = {
  id: 'fictional',
  title: 'Engineer',
  company: 'Acorn',
  description: 'Job posting text',
  sourceHtml: '<main>Posting</main>',
  state: 'lead',
  tags: [],
} as unknown as Card;
let details: CardDetailsModel;
let editor: AddOpportunityModel;
let save: AddOpportunityProps['action'];
let attemptedNavigation: boolean;

vi.mock('../context.ts', () => ({
  useThreadFrame: () => ({
    app: { data: useWorkspaceStore.getState().data, action, navigate, setToast },
    inspect,
    closeJob: { current: null },
  }),
}));
vi.mock('../resize.tsx', () => ({ Grip: () => null, usePanelSize: () => ({ width: 400 }) }));
vi.mock('../jobs/InspectorContents.tsx', () => ({ InspectorContents: () => null }));
vi.mock('@/components/DiscardChanges/index.tsx', () => ({ DiscardChanges: () => null }));
vi.mock('@tanstack/react-router', async (load) => ({
  ...(await load<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
  useBlocker: ({ disabled }: { disabled: boolean }) => ({
    status: attemptedNavigation && !disabled ? 'blocked' : 'idle',
    proceed,
    reset,
  }),
}));
// Drive the real hooks through render-phase updates. Keep their guards and action wrappers intact.
vi.mock('@/components/AddOpportunity/hooks/useAddOpportunity.ts', async (load) => {
  const real =
    await load<typeof import('@/components/AddOpportunity/hooks/useAddOpportunity.ts')>();
  return {
    useAddOpportunity: (props: AddOpportunityProps) => {
      editor = real.useAddOpportunity(props);
      save = props.action;
      const marked = useRef(false);
      if (props.card && !marked.current) {
        marked.current = true;
        editor.markDirty();
      }
      return editor;
    },
  };
});
vi.mock('@/components/CardDetails/hooks/useCardDetails.ts', async (load) => {
  const real = await load<typeof import('@/components/CardDetails/hooks/useCardDetails.ts')>();
  return {
    useCardDetails: (props: CardDetailsContentProps) => {
      details = real.useCardDetails(props);
      const step = useRef(0);
      if (step.current === 0) details.setActivityDirty(true);
      if (step.current === 1) details.openChat('same-job', 'run');
      step.current++;
      return details;
    },
  };
});

beforeEach(() => {
  vi.resetAllMocks();
  attemptedNavigation = false;
  const data = {
    workspace: true,
    cards: [],
    roles: [],
    runs: [],
    approvals: [],
    runtimes: [],
    conversations: [{ id: 'same-job', cardId: card.id }],
  } as unknown as Snapshot;
  useWorkspaceStore.setState({ data });
});
afterEach(() => {
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState());
});

it('asks before opening a same-job run and dismisses the dirty inspector before navigating', () => {
  renderToStaticMarkup(createElement(Inspector, { card, initialSection: 'activity' }));
  expect(details.guard.open).toBe(true);
  expect(inspect).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
  details.guard.discard();
  expect(inspect).toHaveBeenCalledWith(null);
  expect(inspect).toHaveBeenCalledBefore(navigate);
  expect(navigate).toHaveBeenCalledWith({
    to: '/chat/$thread',
    params: { thread: 'same-job' },
    search: { run: 'run' },
  });
  expect(action).not.toHaveBeenCalled();
});

it('closes the nested dirty editor before proceeding with a blocked route change', () => {
  attemptedNavigation = true;
  renderToStaticMarkup(createElement(JobEditor, { card, onClose: close }));
  expect(editor.guard.open).toBe(true);
  expect(close).not.toHaveBeenCalled();
  editor.guard.discard();
  expect(close).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledBefore(proceed);
  expect(proceed).toHaveBeenCalledOnce();
  expect(action).not.toHaveBeenCalled();
});

it('keeps the dirty editor when navigation is cancelled', () => {
  attemptedNavigation = true;
  renderToStaticMarkup(createElement(JobEditor, { card, onClose: close }));
  editor.guard.keepEditing();
  expect(reset).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  expect(proceed).not.toHaveBeenCalled();
});

it.each(['/cards', '/tracking/external'])(
  'shows the accepted %s receipt before navigating, without a second POST',
  async (path) => {
    const initial = useWorkspaceStore.getState().data!;
    const receipt =
      path === '/cards' ? card : { ...card, state: 'submitted', tracking: { origin: 'external' } };
    action.mockRejectedValue(new ActionRefreshError(receipt, new Error('Offline')));
    navigate.mockImplementation(() => {
      const next = useWorkspaceStore.getState().data!;
      expect(next).not.toBe(initial);
      expect(next.cards).not.toBe(initial.cards);
      expect(next.cards).toHaveLength(1);
      expect(next.cards[0]).toMatchObject({
        id: receipt.id,
        state: receipt.state,
        description: '',
      });
      expect(next.cards[0]).not.toHaveProperty('sourceHtml');
      if (path !== '/cards') expect(next.cards[0].tracking?.origin).toBe('external');
    });
    renderToStaticMarkup(createElement(JobEditor, { onClose: close }));
    await expect(save(path, 'POST', {})).resolves.toBe(receipt);
    expect(initial.cards).toEqual([]);
    expect(receipt.description).toBe('Job posting text');
    expect(action).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith({ to: '/', search: { job: card.id } });
    expect(setToast).toHaveBeenCalledWith(expect.stringContaining('Job saved'), 'error');
  },
);

it('keeps a newer version of the same card that arrived during the save', async () => {
  renderToStaticMarkup(createElement(JobEditor, { onClose: close }));
  const data = { ...useWorkspaceStore.getState().data!, cards: [{ ...card, title: 'Updated' }] };
  useWorkspaceStore.setState({ data });
  action.mockRejectedValueOnce(new ActionRefreshError(card, null));
  await save('/cards', 'POST');
  expect(useWorkspaceStore.getState().data).toBe(data);
});

it('propagates ordinary save failures without creating a local job or navigating', async () => {
  const data = useWorkspaceStore.getState().data;
  renderToStaticMarkup(createElement(JobEditor, { onClose: close }));
  action.mockRejectedValueOnce(new Error('Rejected'));
  await expect(save('/cards', 'POST')).rejects.toThrow('Rejected');
  expect(navigate).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(useWorkspaceStore.getState().data).toBe(data);
});
