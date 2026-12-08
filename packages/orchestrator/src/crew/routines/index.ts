import { conversation } from '../conversations.ts';
import { requireRole } from '../role-lookup.ts';
import { baseRoutines, type Card, type Role, type RoleId, type Routine } from '@pitchcrew/core';
import { effectiveRoutineContent } from '@pitchcrew/core/base-routines';
import { randomUUID } from 'node:crypto';
import type { CrewContext } from '../types.ts';
import { nextOccurrence, parseRoutine } from './schedule.ts';

const localTimezone = (): string => {
  const candidate = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!candidate) return 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone: candidate }).format();
    return candidate;
  } catch {
    return 'UTC';
  }
};

/**
 * Seeds built-in starter routines once, paused by default. Existing rows—including edited, renamed
 * or deleted tombstones—are left alone, and starters whose default agent is missing or retired are
 * skipped.
 */
export const seedStarterRoutines = (context: CrewContext, now = new Date()): void => {
  const existing = new Set(context.board.list<Routine>('routine').map((routine) => routine.id));
  const activeRoles = new Set(
    context.board
      .list<Role>('role')
      .filter((role) => !role.retiredAt)
      .map((role) => role.id),
  );
  const nowIso = now.toISOString();
  const timezone = localTimezone();
  for (const starter of baseRoutines) {
    if (existing.has(starter.id) || !activeRoles.has(starter.roleId)) continue;
    const candidate = parseRoutine({
      name: starter.name,
      roleId: starter.roleId,
      content: starter.content,
      cardId: null,
      conversationId: null,
      startAt: nowIso,
      timezone,
      cron: starter.cron,
      intervalMinutes: null,
      maxRuns: null,
      endsAt: null,
      enabled: false,
    });
    const startAt = nextOccurrence(candidate);
    if (!startAt) continue;
    const routine: Routine = {
      ...candidate,
      id: starter.id,
      startAt,
      createdBy: 'user',
      updatedBy: 'user',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      runCount: 0,
      nextRunAt: startAt,
      lastRunId: null,
      lastScheduledAt: null,
      error: '',
    };
    context.board.record('routine', routine, 'system', `Added starter routine: ${routine.name}`);
  }
};

export const routines = (context: CrewContext): Routine[] => {
  return context.board
    .list<Routine>('routine')
    .filter((routine) => !routine.deletedAt)
    .map((routine) => ({
      ...routine,
      content: effectiveRoutineContent(routine.id, routine.roleId, routine.content),
    }));
};

export const saveRoutine = (
  context: CrewContext,
  data: unknown,
  id?: string,
  actor: 'user' | RoleId = 'user',
): Routine => {
  const input = parseRoutine(data);
  const current = id ? context.board.get<Routine>('routine', id) : undefined;
  if (current?.deletedAt) throw new Error('This routine was deleted.');
  requireRole(context, input.roleId);
  if (input.cardId) context.board.get<Card>('card', input.cardId);
  if (input.conversationId) {
    const target = conversation(context, input.conversationId);
    if (
      !target.participants.includes(input.roleId) ||
      target.cardId !== input.cardId ||
      ['history', 'agent_dm'].includes(target.kind)
    )
      throw new Error('Choose a writable conversation with this agent and the same job scope.');
  }
  const now = new Date().toISOString();
  const changed =
    !current ||
    input.startAt !== current.startAt ||
    input.cron !== current.cron ||
    input.intervalMinutes !== current.intervalMinutes ||
    input.timezone !== current.timezone;
  let nextRunAt = changed ? nextOccurrence(input) : current.nextRunAt;
  if (current && !changed && !nextRunAt && (input.cron || input.intervalMinutes))
    nextRunAt = nextOccurrence(input, current.lastScheduledAt ?? now);
  if (
    (input.maxRuns && (current?.runCount ?? 0) >= input.maxRuns) ||
    (input.endsAt && nextRunAt && Date.parse(nextRunAt) > Date.parse(input.endsAt))
  )
    nextRunAt = null;
  if (!current && !nextRunAt) throw new Error('This schedule has no occurrence before its end.');
  const routine: Routine = {
    ...input,
    id: current?.id ?? randomUUID(),
    createdBy: current?.createdBy ?? actor,
    updatedBy: actor,
    createdAt: current?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
    runCount: current?.runCount ?? 0,
    nextRunAt,
    lastRunId: current?.lastRunId ?? null,
    lastScheduledAt: current?.lastScheduledAt ?? null,
    error: '',
  };
  context.board.record(
    'routine',
    routine,
    actor,
    `${current ? 'Updated' : 'Created'} routine: ${routine.name}`,
  );
  return routine;
};

export const deleteRoutine = (
  context: CrewContext,
  id: string,
  actor: 'user' | RoleId = 'user',
): { ok: boolean } => {
  const routine = context.board.get<Routine>('routine', id);
  if (!routine.deletedAt)
    context.board.record(
      'routine',
      {
        ...routine,
        enabled: false,
        nextRunAt: null,
        deletedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      actor,
      `Deleted routine: ${routine.name}`,
    );
  return { ok: true };
};
