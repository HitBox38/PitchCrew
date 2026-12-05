import {
  approvalLifecycle,
  states,
  type Approval,
  type Card,
  type CardState,
} from '@pitchcrew/core';
import type { Board } from '../index.ts';
import { runsWithStatus } from './runs.ts';

/** User-only bookkeeping; never launches work, exports a packet or submits an application. */
export const setCardStatus = (board: Board, id: string, state: CardState): Card => {
  if (!states.includes(state)) throw new Error('Unknown job status.');
  return board.db.transaction(() => {
    const card = board.get<Card>('card', id);
    if (card.owner || runsWithStatus(board, ['running']).some((run) => run.cardId === id))
      throw new Error('Wait for the active run or cancel it before moving this card.');
    if (card.state === state) return card;
    const now = new Date().toISOString();
    const next = board.record(
      'card',
      { ...card, state, updatedAt: now, statusEffectiveAt: now },
      'user',
      `User changed status to ${state.replaceAll('_', ' ')}`,
    ).data as Card;
    for (const approval of board.list<Approval>('approval')) {
      if (approval.cardId !== id || !approvalLifecycle.is('open', approval.status)) continue;
      board.record(
        'approval',
        { ...approval, status: 'rejected', decidedAt: now },
        'user',
        'Invalidated approval after a manual status change',
      );
    }
    return next;
  })();
};
