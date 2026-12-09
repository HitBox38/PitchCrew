import type { ChatStreamState, Run, Snapshot } from '@pitchcrew/core';

const rememberThinking = (
  runs: readonly Run[] | undefined,
  into: Map<string, Map<string, string>>,
) => {
  for (const run of runs ?? []) {
    let steps = into.get(run.id);
    for (const entry of run.activity ?? []) {
      if (entry.kind !== 'reasoning' || !entry.text) continue;
      if (!steps) into.set(run.id, (steps = new Map()));
      steps.set(entry.id, entry.text);
    }
  }
};

const fillThinking = (run: Run, steps: Map<string, string> | undefined): Run => {
  if (!steps?.size || !run.activity?.length) return run;
  let activity: NonNullable<Run['activity']> | undefined;
  for (let index = 0; index < run.activity.length; index++) {
    const entry = run.activity[index]!;
    if (entry.kind !== 'reasoning' || entry.text) continue;
    const text = steps.get(entry.id);
    if (!text) continue;
    activity ??= run.activity.slice();
    activity[index] = { ...entry, text };
  }
  return activity ? { ...run, activity } : run;
};

/**
 * Keeps thinking text the open window already has when a later frame omits it. Renderer memory
 * only: nothing here is written to storage.
 */
export const retainLiveThinking = (
  previous: Snapshot | null | undefined,
  next: Snapshot,
): Snapshot => {
  if (!previous) return next;
  const texts = new Map<string, Map<string, string>>();
  rememberThinking(previous.runs, texts);
  rememberThinking(previous.activityRuns, texts);
  if (!texts.size) return next;
  const map = (runs: Run[]) => {
    let changed = false;
    const mapped = runs.map((run) => {
      const filled = fillThinking(run, texts.get(run.id));
      if (filled !== run) changed = true;
      return filled;
    });
    return changed ? mapped : runs;
  };
  const runs = map(next.runs);
  const activityRuns = next.activityRuns ? map(next.activityRuns) : undefined;
  if (runs === next.runs && activityRuns === next.activityRuns) return next;
  return { ...next, runs, ...(next.activityRuns ? { activityRuns } : {}) };
};

/** A newer persisted projection also recovers messages written outside this stream. */
export const mergeChatState = (snapshot: Snapshot, state: ChatStreamState | null): Snapshot => {
  const persisted = snapshot.messageHistory;
  const streamed = state?.messageHistory;
  const merged =
    state &&
    persisted &&
    streamed &&
    Number(persisted.revision.split(':')[0]) > Number(streamed.revision.split(':')[0])
      ? {
          ...snapshot,
          ...state,
          messages: snapshot.messages,
          notificationMessages: snapshot.notificationMessages,
          messageHistory: persisted,
          userInputs: snapshot.userInputs,
        }
      : { ...snapshot, ...state };
  return retainLiveThinking(snapshot, merged);
};
