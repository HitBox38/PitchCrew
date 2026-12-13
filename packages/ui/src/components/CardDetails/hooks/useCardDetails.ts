import { useJobWork } from '@/components/JobWorkStatus/hooks/useJobWork.ts';
import { useNavigate } from '@tanstack/react-router';
import type { ApplicationSection, CardDetailsContentProps, JobSection } from '../types.ts';
import { jobAgents, latestJobFailure } from '../helpers.ts';
import {
  addApplicationSection,
  cardEditBlocker,
  cardRunRoleId,
  defaultApplicationSections,
  dispatchCardAction,
} from '../details-state.ts';
import type { Card, Packet } from '@pitchcrew/core';
import { useState } from 'react';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges.ts';
import { packetExported } from '@/lib/job-step.ts';
import { useApplicationBrief } from '@/ApplicationBriefReview/hooks/useApplicationBrief.ts';
import { useExportChoices } from './useExportChoices.ts';
import { prepareShortenDraft, styleWriter } from '@/DocumentStyles/shorten.ts';

export const useCardDetails = (props: CardDetailsContentProps) => {
  const { card, data, action } = props;
  const navigate = useNavigate();
  const [tab, setTab] = useState<JobSection>(props.initialSection ?? 'job');
  const [focusSection, setFocusSection] = useState<ApplicationSection | null>(null);
  const [briefDirty, setBriefDirty] = useState(false);
  const [activityDirty, setActivityDirty] = useState(false);
  // Freeze the exact posting and edit token at the click, even if the editor module is still loading.
  const [editingCard, setEditingCard] = useState<Card | null>(null);
  // Comparing the brief with the original posting widens the sheet while Application is open.
  const [comparing, setComparing] = useState(false);
  const dirty = briefDirty || activityDirty;
  const guard = useUnsavedChanges(dirty, props.onNavigateAway);
  const [document, setDocument] = useState<keyof Omit<Packet, 'claims'>>('resume');
  // Untouched (null), Application opens on the current step and follows it as the job moves.
  const [sections, setSections] = useState<ApplicationSection[] | null>(
    props.initialSection === 'application' ? ['brief'] : null,
  );
  const work = useJobWork(card);
  const exportChoices = useExportChoices(card, action);
  const agents = jobAgents(card.id, data);
  const run = agents.find(({ run }) => run.status === 'running')?.run;
  // Only work the daemon confirmed blocks the job; a pending request disables just its own control.
  const busy = Boolean(run) || Boolean(card.owner) || work.preparing;
  const closeForNavigation = props.onNavigateAway ?? props.onClose;
  const leaveTo = (navigateTo: () => unknown) =>
    guard.requestLeave(() => {
      closeForNavigation();
      void navigateTo();
    });
  const brief = useApplicationBrief({
    card,
    roles: data.roles,
    busy,
    onDirtyChange: setBriefDirty,
    onInspection: (threadId) =>
      leaveTo(() => navigate({ to: '/chat/$thread', params: { thread: threadId } })),
  });
  const exported = packetExported(card, data.approvals);
  const openSections = sections ?? defaultApplicationSections(card, brief.confirmed, exported);
  const openApplication = (section: ApplicationSection) => {
    setTab('application');
    setSections((list) => addApplicationSection(list, openSections, section));
    setFocusSection(section);
  };
  const setEditing = (open: boolean) => setEditingCard(open ? card : null);
  return {
    ...props,
    work,
    tab,
    setTab,
    focusSection,
    setFocusSection,
    document,
    setDocument,
    brief,
    exportChoices,
    sections: openSections,
    setSections,
    openApplication,
    setActivityDirty,
    guard,
    agents,
    run,
    busy,
    editingCard,
    setEditing,
    comparing: comparing && tab === 'application',
    setComparing,
    editBlocker: cardEditBlocker(card, { busy, sourceCurrent: props.sourceCurrent, dirty }),
    act: (path: string, body?: unknown, success?: string) =>
      dispatchCardAction(card.id, data.roles, action, path, body, success),
    exported,
    runRole: cardRunRoleId(card, data, brief.roleId),
    failed: latestJobFailure(card.id, data.runs),
    onClose: () => guard.requestLeave(props.onClose),
    openPacket: () => guard.requestLeave(props.onPacket),
    openQueue: () => leaveTo(() => navigate({ to: '/queue' })),
    openWriting: () => leaveTo(() => navigate({ to: '/settings', search: { section: 'writing' } })),
    documentWriter: styleWriter(card, data.roles),
    shortenResume: () =>
      guard.requestLeave(() => {
        void prepareShortenDraft(card, data, action).then(
          (thread) => {
            if (thread) {
              closeForNavigation();
              void navigate({ to: '/chat/$thread', params: { thread } });
            }
          },
          () => {},
        );
      }),
    openChat: (thread: string, runId: string) =>
      guard.requestLeave(() => props.onChat(thread, runId)),
  };
};
