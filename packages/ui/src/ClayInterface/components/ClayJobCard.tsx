import type { Card, Snapshot } from '@pitchcrew/core';
import { useId, type Ref } from 'react';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import { useJobWork } from '@/components/JobWorkStatus/hooks/useJobWork.ts';
import type { JobSignal } from '../signals.ts';
import { clayJobCardPresentation } from '../jobs.ts';
import { StageTrack } from './StageTrack.tsx';

type ClayJobCardProps = {
  card: Card;
  signal: JobSignal;
  data: Snapshot;
  onOpen: (id: string) => void;
  buttonRef?: Ref<HTMLButtonElement>;
};

/**
 * Identity, one 20px line for the decision, live agent activity or named wait, the fit (or a
 * visible "Not scored") and, while in progress, the stage track.
 */
export const ClayJobCard = ({ card, signal, data, onOpen, buttonRef }: ClayJobCardProps) => {
  const fitId = useId();
  // Requested, queued or held work that has no run yet, shown before the request completes.
  const work = useJobWork(card);
  const view = clayJobCardPresentation(card, signal, data, work);
  // An agent preparing an approved application is not a wait on the user, and its run is live.
  return (
    <button
      ref={buttonRef}
      type="button"
      className="clay-job-card"
      aria-label={`Open ${card.title} at ${card.company}`}
      aria-describedby={fitId}
      data-asks={view.dataAsks}
      data-working={view.dataWorking}
      onClick={() => onOpen(card.id)}
    >
      <span className="clay-job-card-company">{card.company}</span>
      <span className="clay-job-card-title">{card.title}</span>
      <span className="clay-job-card-footer">
        {view.spinning ? <span className="clay-job-spinner" aria-hidden="true" /> : null}
        {view.agent ? <RoleAvatar agentRole={view.agent} size="small" /> : null}
        {view.waiting ? (
          <output className="clay-job-card-status" title={view.waiting.reason}>
            {view.waiting.label}
          </output>
        ) : (
          <span className="clay-job-card-status" title={view.line.text}>
            {view.line.text}
          </span>
        )}
        <span
          id={fitId}
          className="clay-job-card-fit"
          data-unscored={view.dataUnscored}
          title={view.fitTitle}
        >
          {view.unscored ? 'Not scored' : <span className="sr-only">Fit </span>}
          {card.fit}
        </span>
      </span>
      {view.progress ? (
        <StageTrack
          state={card.state}
          live={view.working}
          tone={view.stageTone}
          stage={view.stage}
        />
      ) : null}
    </button>
  );
};
