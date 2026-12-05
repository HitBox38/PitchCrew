import { describe, expect, it, vi } from 'vitest';
import { collect, pages, send } from '../../../scripts/engineering-analytics/collector.ts';
import {
  mergedPullRequestEvent,
  runEvents,
} from '../../../scripts/engineering-analytics/events.ts';

const run = {
  id: 123,
  run_attempt: 1,
  name: 'CI',
  status: 'completed',
  conclusion: 'success',
  event: 'pull_request',
  head_sha: 'private-sha',
  actor: { login: 'private-identity' },
};
const job = {
  id: 456,
  name: 'Lint, format, types and build',
  status: 'completed',
  conclusion: 'success',
  started_at: '2026-10-12T12:00:00Z',
  completed_at: '2026-10-12T12:05:00Z',
  runner_name: 'private-runner',
  steps: [
    {
      number: 4,
      name: 'Build public landing page',
      status: 'completed',
      conclusion: 'success',
      started_at: '2026-10-12T12:01:00Z',
      completed_at: '2026-10-12T12:02:00Z',
    },
  ],
};
const pr = {
  number: 1,
  draft: false,
  base: { ref: 'dev' },
  user: { type: 'User', login: 'private-identity' },
  title: 'private-title',
  body: 'private-body',
  created_at: '2026-10-10T12:00:00Z',
  merged_at: '2026-10-12T12:00:00Z',
  updated_at: '2026-10-12T12:00:00Z',
};

describe('content-free engineering analytics', () => {
  it('drops private names, actors, SHA, PR text and unsupported command names', () => {
    const events = [
      ...runEvents(run, [
        job,
        {
          ...job,
          id: 999,
          name: 'private-job',
          steps: [{ ...job.steps[0], name: 'private-command' }],
        },
      ]),
      mergedPullRequestEvent(pr),
    ];
    expect(JSON.stringify(events)).not.toContain('private-');
    expect(events.every((item) => item?.properties.$process_person_profile === false)).toBe(true);
    expect(events[3]?.properties.job).toBe('other');
  });
  it('refuses private repository metadata before reading CI or PR records', async () => {
    const read = vi.fn(async () => ({ private: true }));
    await expect(collect(read, new Date('2026-10-11'), new Date('2026-10-13'))).rejects.toThrow(
      'public repository',
    );
    expect(read).toHaveBeenCalledTimes(1);
    await expect(pages(async () => ({ unexpected: [] }), 'runs', 'workflow_runs')).rejects.toThrow(
      'response shape',
    );
  });
  it('only accepts public project tokens and posts bounded batches to fixed EU capture', async () => {
    const events = runEvents(run, [job]);
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    await expect(send(events, 'phx_personal-key', fetcher)).rejects.toThrow('public project token');
    expect(fetcher).not.toHaveBeenCalled();
    await send(
      Array.from({ length: 101 }, () => events[0]!),
      'phc_test123',
      fetcher,
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0]?.[0]).toBe('https://eu.i.posthog.com/batch/');
    expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe('error');
    const body = JSON.parse(fetcher.mock.calls[0]?.[1]?.body as string);
    expect(body.batch).toHaveLength(100);
    expect(body.batch[0].uuid).toBe(events[0]?.uuid);
    await expect(
      send(
        events,
        'phc_test123',
        async () => new Response('private-server-error', { status: 500 }),
      ),
    ).rejects.toThrow('HTTP 500');
  });
});
