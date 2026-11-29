import { adapters } from '@pitchcrew/adapters';
import type { ChatRequest, Conversation } from '@pitchcrew/core';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, setup, waitForSnapshot } from './helpers/daemon.ts';

vi.mock('../../adapters/src/process/executable.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../adapters/src/process/executable.ts')>();
  return {
    ...actual,
    runtimeCommand: (command: string, args: string[]) =>
      command === 'codex'
        ? {
            file: process.execPath,
            args: [fileURLToPath(new URL('./fixtures/codex-mcp-startup.mjs', import.meta.url))],
          }
        : actual.runtimeCommand(command, args),
  };
});

afterEach(cleanup);

it.each([
  { mode: 'transient', launches: 2, status: 'completed' },
  { mode: 'persistent', launches: 2, status: 'failed' },
  { mode: 'permanent', launches: 1, status: 'failed' },
  { mode: 'started', launches: 1, status: 'failed' },
] as const)(
  'handles a $mode MCP startup error in the queue',
  async ({ mode, launches, status }) => {
    const { directory, request } = await setup();
    const startupMessages: string[] = [];
    vi.spyOn(adapters.demo, 'chat').mockImplementation((context) =>
      adapters.codex.chat({
        ...context,
        role: { ...context.role, runtime: 'codex' },
        onMessage: (message) => {
          if (context.request === 'Start work') startupMessages.push(message);
          context.onMessage(message);
        },
        mcp: {
          ...context.mcp,
          env: {
            ...context.mcp.env,
            PITCHCREW_MCP_STARTUP_FIXTURE: context.request === 'Next request' ? 'success' : mode,
          },
        },
      }),
    );
    const { result: thread } = await request<Conversation>('/conversations', 'POST', {
      title: 'Fixture queue',
      participants: ['scout'],
    });
    const { result: first } = await request<ChatRequest>(
      `/conversations/${thread.id}/messages`,
      'POST',
      { content: 'Start work' },
    );
    const { result: next } = await request<ChatRequest>(
      `/conversations/${thread.id}/messages`,
      'POST',
      { content: 'Next request' },
    );
    const snapshot = await waitForSnapshot(request, ({ chatRequests = [] }) => {
      const settled = chatRequests.find(({ id }) => id === first.id)?.deliveries[0].status;
      return (
        settled === 'failed' ||
        chatRequests.find(({ id }) => id === next.id)?.deliveries[0].status === 'completed'
      );
    });
    const delivery = snapshot.chatRequests?.find(({ id }) => id === first.id)?.deliveries[0];
    if (!delivery) throw new Error('Missing startup delivery.');
    expect(delivery.status, delivery.error).toBe(status);
    expect(startupMessages).toEqual([
      'Agent started. Preparing a reply…',
      ...(launches === 2 ? ['Pitchcrew MCP startup timed out. Retrying once.'] : []),
    ]);
    expect(
      await readFile(
        join(directory, 'roles', 'scout', 'runs', delivery.runId!, 'launches'),
        'utf8',
      ),
    ).toBe('launch\n'.repeat(launches));
    const queue = snapshot.queue?.queues.find(({ threadId }) => threadId === thread.id);
    if (status === 'failed') {
      expect(queue).toMatchObject({ paused: true, pauseKind: 'failed', reason: delivery.error });
      expect(delivery.error).toContain(
        mode === 'permanent' ? 'connection closed' : 'timed out handshaking',
      );
      expect(snapshot.chatRequests?.find(({ id }) => id === next.id)?.deliveries[0].status).toBe(
        'queued',
      );
    } else {
      expect(queue?.paused ?? false).toBe(false);
      expect(snapshot.runs.filter(({ requestId }) => requestId === first.id)).toHaveLength(1);
    }
  },
);
