import type { Snapshot } from '@pitchcrew/core';
import { workflowSeat } from '@pitchcrew/core/states';

const seats = ['scout', 'writer', 'reviewer'] as const;
const seatNames = { scout: 'Scout', writer: 'Writer', reviewer: 'Reviewer' } as const;

const readySeats = (data: Snapshot, scripted = true) =>
  new Set(
    data.roles
      .filter(
        (role) =>
          !role.retiredAt &&
          role.enabled &&
          (scripted || role.runtime !== 'demo') &&
          data.runtimes.some(
            (runtime) =>
              runtime.id === role.runtime && runtime.available && runtime.applicationIsolation,
          ),
      )
      .map(workflowSeat),
  );

export const setupProgress = (data: Snapshot) => {
  const ready = readySeats(data);
  return {
    profile: data.profile.some((file) => file.content.trim().length > 0),
    crew: seats.every((seat) => ready.has(seat)),
    job: data.cards.some((card) => !card.sample),
  };
};

/** Workflow seats without an enabled agent capable of isolated application work. */
export const missingSeats = (data: Snapshot) => {
  const ready = readySeats(data);
  return seats.filter((seat) => !ready.has(seat)).map((seat) => seatNames[seat]);
};

/** Ready seats whose only ready agents run the scripted Demo runtime (development only). */
export const scriptedSeats = (data: Snapshot) => {
  const ready = readySeats(data);
  const real = readySeats(data, false);
  return seats.filter((seat) => ready.has(seat) && !real.has(seat)).map((seat) => seatNames[seat]);
};

const crewDescription = (missing: string[], scripted: string[]) => {
  if (missing.length)
    return `Set up ${missing.join(', ')} in Crew with a runtime that isolates application work.`;
  if (scripted.length)
    return `${scripted.join(', ')} ${scripted.length > 1 ? 'use' : 'uses'} scripted Demo replies, with no AI calls. Choose real runtimes in Crew.`;
  return 'Scout, Writer and Reviewer are ready.';
};

export const setupChecklistView = (data: Snapshot) => {
  const progress = setupProgress(data);
  const count = Object.values(progress).filter(Boolean).length;
  const current = !progress.profile ? 'profile' : !progress.crew ? 'crew' : 'job';
  const missing = missingSeats(data);
  const scripted = progress.crew ? scriptedSeats(data) : [];
  return {
    progress,
    count,
    current,
    complete: count === 3,
    crewDescription: crewDescription(missing, scripted),
    crewStatus: scripted.length ? 'Ready as scripted examples' : undefined,
    jobCurrent: current === 'job' && !progress.job,
  };
};

export const checklistFooter = (complete: boolean, working: boolean) => ({
  variant: (complete ? 'outline' : 'ghost') as 'outline' | 'ghost',
  action: (complete ? 'completed' : 'dismissed') as 'completed' | 'dismissed',
  label: working ? 'Saving…' : complete ? 'Finish setup' : 'Set up later',
});
