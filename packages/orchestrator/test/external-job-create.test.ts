import { Board } from '@pitchcrew/board';
import { cardInput, type Card, type JobLookupResult } from '@pitchcrew/core';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { CrewContext } from '../src/crew/types.ts';
import { createExternalJob } from '../src/external/jobs.ts';

const resources: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const close of resources.splice(0)) await close();
});
const url = 'https://careers.example.com/jobs/engineer';
const prefill = cardInput.parse({
  company: 'Northwind',
  title: 'Engineer',
  url,
  description: 'Build tools.',
});
const fixture = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-external-job-'));
  const board = new Board(join(directory, 'board.db'));
  resources.push(async () => {
    board.close();
    expect(directory.startsWith(join(tmpdir(), 'pitchcrew-external-job-'))).toBe(true);
    await rm(directory, { recursive: true, force: true });
  });
  const lookup = vi.fn<(_value: unknown, signal?: AbortSignal) => Promise<JobLookupResult>>();
  const context = { board, jobSources: { lookup } } as unknown as CrewContext;
  return { board, lookup, context };
};

it('returns saved links immediately on retry even when the provider becomes unavailable', async () => {
  const { board, lookup, context } = await fixture();
  lookup.mockResolvedValue({
    status: 'found',
    prefill: { ...prefill, jobIdentifier: '' },
    duplicates: [],
  });
  const first = await createExternalJob(context, { url });
  expect(first).toHaveProperty('card');
  lookup.mockRejectedValue(new Error('Offline'));
  expect(await createExternalJob(context, { url: `${url}?utm_source=retry` })).toMatchObject({
    status: 'duplicate',
    duplicates: [{ id: board.list<Card>('card')[0]!.id, state: 'lead' }],
  });
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(board.list('card')).toHaveLength(1);
});

it.each([false, true])(
  'bounds a stalled lookup and ignores its late result (fallback: %s)',
  async (fallback) => {
    const { board, lookup, context } = await fixture();
    let finish!: (result: JobLookupResult) => void;
    lookup.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    vi.useFakeTimers();
    const pending = createExternalJob(context, fallback ? prefill : { url });
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(15_001);
    expect(settled).toBe(true);
    expect(await pending).toMatchObject(
      fallback
        ? { card: { description: prefill.description } }
        : {
            status: 'needs_details',
            reason: expect.stringContaining('timed out'),
          },
    );
    expect(lookup.mock.calls[0]![1]?.aborted).toBe(true);
    finish({ status: 'found', prefill: { ...prefill, jobIdentifier: '' }, duplicates: [] });
    await Promise.resolve();
    expect(board.list('card')).toHaveLength(fallback ? 1 : 0);
  },
);

it('turns unexpected lookup errors into actionable results without echoing private error text', async () => {
  const { board, lookup, context } = await fixture();
  lookup.mockRejectedValue(new Error('transport failure with fictional-private-token'));
  const result = await createExternalJob(context, { url });
  expect(result).toMatchObject({
    status: 'needs_details',
    reason: expect.stringContaining('complete original'),
  });
  expect(JSON.stringify(result)).not.toContain('fictional-private-token');
  expect(board.list('card')).toHaveLength(0);
});

it('saves supplied original text after a bounded failed lookup and coalesces concurrent retries', async () => {
  const { board, lookup, context } = await fixture();
  lookup.mockResolvedValue({ status: 'failed', reason: 'Unavailable' });
  const results = await Promise.all([
    createExternalJob(context, prefill),
    createExternalJob(context, prefill),
  ]);
  expect(results.filter((result) => 'card' in result)).toHaveLength(1);
  expect(
    results.filter((result) => 'status' in result && result.status === 'duplicate'),
  ).toHaveLength(1);
  expect(board.list('card')).toHaveLength(1);
});
