import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { executingRuns } from '@/lib/work-queue.ts';
import { Button } from '@pitchcrew/design-system/button';
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@pitchcrew/design-system/popover';
import { ChevronDown } from 'lucide-react';
import { currentStageTone, stepLabel, trackIndex } from '../helpers.ts';
import { cardPacketStage } from '../packet-guidance.ts';
import { jobAsks } from '../signals.ts';
import { NextUp } from './NextUp.tsx';
import { StageTrack } from './StageTrack.tsx';
import { stateLabels } from '@/lib/labels.ts';

type Props = { thread: string; onOpenCard: (id: string) => void };

/** Compact header stage pill opening the full 6-step track and next-up guidance in a popover. */
export const JobStagePopover = ({ thread, onOpenCard }: Props) => {
  const data = useWorkspaceStore((state) => state.data);
  const cardId = data?.conversations?.find((item) => item.id === thread)?.cardId;
  const card = cardId ? data?.cards.find((item) => item.id === cardId) : undefined;
  const current = card ? trackIndex(card.state) : null;
  if (!data || !card) return null;
  const live = executingRuns(data.runs).some((run) => run.cardId === card.id);
  const asks = jobAsks(card.id, data);
  const stage = cardPacketStage(card, data.approvals);
  const tone = currentStageTone(card.state, { asks, live, stage });
  const label = current === null ? stateLabels[card.state] : stepLabel(card.state, current, stage);
  const fit = card.fit !== null ? `Fit ${card.fit}` : '';
  const packet = card.packetFit ? `Packet match ${card.packetFit.score}` : '';
  const meta = [fit, packet, card.location.trim()].filter(Boolean).join(' · ');
  const aria = `${card.company} progress: ${label}${fit ? `, ${fit}` : ''}`;
  return (
    <Popover>
      <PopoverTrigger
        render={<Button variant="ghost" size="xs" className="chat-stage-pill" aria-label={aria} />}
      >
        <span
          className="clay-bead"
          data-size="sm"
          data-tone={tone}
          data-live={tone === 'plum' ? '' : undefined}
          aria-hidden="true"
        />
        <span className="chat-stage-pill-label">{label}</span>
        {fit ? <span className="chat-stage-fit">{fit}</span> : null}
        <ChevronDown size={12} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className="chat-stage-popover">
        <div className="chat-stage-popover-header">
          <PopoverTitle>
            {card.company} · {card.title}
          </PopoverTitle>
          {meta ? <p className="chat-stage-popover-meta">{meta}</p> : null}
        </div>
        {current !== null ? (
          <>
            <StageTrack
              state={card.state}
              live={live}
              tone={asks ? 'ochre' : undefined}
              size="md"
              labelled
              stage={stage}
            />
            <NextUp card={card} data={data} />
          </>
        ) : null}
        <div className="chat-stage-popover-actions">
          <Button variant="outline" size="sm" onClick={() => onOpenCard(card.id)}>
            Open job
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
};
