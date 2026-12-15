import {
  assertTransition,
  type Card,
  type CardInput,
  type CardState,
  type Run,
} from '@pitchcrew/core';
import { randomUUID } from 'node:crypto';
import { guardCrewMove } from './lifecycle.ts';
import type { BoardContext } from './types.ts';

export const createCard = (
  context: BoardContext,
  input: CardInput,
  sample: boolean = false,
  actor = 'user',
): Card => {
  const now = new Date().toISOString();
  const card: Card = {
    ...input,
    id: randomUUID(),
    state: 'lead',
    fit: null,
    owner: null,
    packet: null,
    feedback: [],
    createdAt: now,
    updatedAt: now,
    sample,
  };
  return context.record('card', card, actor, `Added ${card.company} to the board`).data as Card;
};
export const updateCard = (
  context: BoardContext,
  id: string,
  patch: Partial<
    Pick<
      Card,
      | 'packet'
      | 'feedback'
      | 'fit'
      | 'packetFit'
      | 'owner'
      | 'formAssessments'
      | 'submissionAttempts'
      | 'applicationContext'
      | 'packetContextRevision'
      | 'packetReview'
      | 'packetChanges'
      | 'packetSkills'
      | 'detectorAdvisories'
      | 'documentStyle'
      | 'documentStyleOffer'
    >
  >,
  actor: string,
  message: string,
): Card => {
  const previous = context.get<Card>('card', id);
  const card = { ...previous, ...patch, updatedAt: new Date().toISOString() };
  // Replacing a packet without delivery data clears stale skill records from the previous draft.
  if ('packet' in patch) card.packetSkills = patch.packetSkills;
  if (
    JSON.stringify(previous.packet) !== JSON.stringify(card.packet) ||
    previous.applicationContext?.revision !== card.applicationContext?.revision
  )
    card.packetFit = undefined;
  return context.record('card', card, actor, message).data as Card;
};
export const move = (
  context: BoardContext,
  id: string,
  state: CardState,
  actor: string,
  message?: string,
): Card => {
  const card = context.get<Card>('card', id);
  assertTransition(card.state, state);
  const now = new Date().toISOString();
  const next = {
    ...card,
    state,
    updatedAt: now,
    ...(actor === 'user' ? { statusEffectiveAt: now } : {}),
  };
  return context.record('card', next, actor, message ?? `Moved to ${state.replaceAll('_', ' ')}`)
    .data as Card;
};
/**
 * Saves a job that crew work moved to a new status, checked against the workflow graph plus its
 * rework moves (`crewTransitions`) inside the write transaction. Callers pass the whole next card
 * because these writes also clear reviews or change the owner.
 */
export const crewMove = (context: BoardContext, next: Card, actor: string, message: string): Card =>
  context.db.transaction(() => {
    guardCrewMove(context, context.get<Card>('card', next.id).state, next.state);
    return context.record('card', next, actor, message).data as Card;
  })();
export const hasActiveRun = (context: BoardContext, cardId: string): boolean => {
  // Select running rows through the status index before parsing: every historical run carries its
  // role and skill snapshot, and this check sits on board moves, approvals and bulk job tools.
  const rows = context.db
    .prepare(
      "SELECT json FROM entities WHERE kind='run' AND json_extract(json,'$.status')='running'",
    )
    .all() as { json: string }[];
  return rows.some((row) => {
    const run = JSON.parse(row.json) as Run;
    return run.cardId === cardId && run.mode !== 'chat';
  });
};
