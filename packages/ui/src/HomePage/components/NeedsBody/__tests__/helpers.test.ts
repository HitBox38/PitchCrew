import { describe, expect, it } from 'vitest';
import type { Snapshot, WorkQueueView } from '@pitchcrew/core';
import { attentionItems, type AttentionKind } from '@/lib/attention.ts';
import { delivery, everyKind, request, run } from '@/lib/__tests__/attention-fixture.ts';
import { sinceLabel } from '@/lib/time.ts';
import { openRowWords } from '../helpers.ts';

const itemOf = (data: Snapshot, kind: AttentionKind) =>
  attentionItems(data).find((item) => item.kind === kind)!;

/** `everyKind()` with Corvid's job queue changed, for each way a request or follow-up stops. */
const corvid = (lane: Partial<WorkQueueView>) => {
  const data = everyKind();
  return {
    ...data,
    runs: [...data.runs, run('run-parent', { roleId: 'reviewer', status: 'completed' })],
    queue: {
      ...data.queue!,
      queues: data.queue!.queues.map((entry) =>
        entry.id === 'job:corvid' ? { ...entry, ...lane } : entry,
      ),
    },
  };
};
/** Corvid's fit, its delivery stopped with this error. */
const stopped = (error: string, status: 'failed' | 'paused' = 'failed') => [
  request('fit-corvid', {
    boardAction: 'fit',
    deliveries: [{ ...delivery('scout', status, 'run-corvid'), error }],
  }),
];
const failureWords = (data: Snapshot) => openRowWords(itemOf(data, 'failure'), data);
/** Who stopped and when, as a failure's who line says it when its reason only echoes the headline. */
const stoppedBy = (data: Snapshot, agent: string) => {
  const at = itemOf(data, 'failure').askedAt;
  return at ? `${agent} · ${sinceLabel(Date.parse(at), Date.now())}` : agent;
};

describe('The open row’s words', () => {
  it('heads a question with the question itself, as every kind heads its row with the ask', () => {
    const data = everyKind();
    const item = itemOf(data, 'question');
    const asked = data.userInputs!.find((entry) => entry.id === item.entityId)!;
    const words = openRowWords(item, data);
    expect(words.headline).toBe(asked.question);
    expect(words.provenance).toMatch(/^Writer asked/);
    // No kind leaves its open row without a headline.
    const items = attentionItems(data);
    expect(items.filter((entry) => !openRowWords(entry, data).headline)).toEqual([]);
  });

  it('says a failure once: a reason that restates the headline gives way to who and when', () => {
    // "Scout stopped." says again what "Scout’s fit evaluation stopped before finishing" says.
    const data = everyKind();
    expect(failureWords(data)).toEqual({
      headline: 'Scout’s fit evaluation stopped before finishing',
      provenance: stoppedBy(data, 'Scout'),
    });
    expect(stoppedBy(data, 'Scout')).toMatch(/^Scout · .*\d:\d\d/);
    for (const error of [
      'Scout stopped before finishing.',
      'Scout’s fit evaluation stopped before finishing. Retry or skip this request.',
    ]) {
      const echo = corvid({ requests: stopped(error) });
      expect(failureWords(echo).provenance).toBe(stoppedBy(echo, 'Scout'));
    }
    // A reason with a fact of its own stays: after the agent, or verbatim when it names it.
    expect(failureWords(corvid({ requests: stopped('Codex exited (1).') })).provenance).toBe(
      'Scout · Codex exited (1).',
    );
    const named = 'Scout stopped: the runtime exited with code 1.';
    expect(failureWords(corvid({ requests: stopped(named) })).provenance).toBe(named);
  });
});
