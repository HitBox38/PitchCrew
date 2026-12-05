import { cardInput, type ChatContext, type RunContext } from '@pitchcrew/core';
import { setTimeout } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { createDemo } from '../src/demo/index.ts';

const context = (signal = new AbortController().signal): RunContext => ({
  card: {
    ...cardInput.parse({ company: 'Example', title: 'Engineer', description: 'Build interfaces' }),
    id: 'fixture',
    state: 'lead',
    fit: null,
    owner: null,
    packet: null,
    feedback: [],
    createdAt: '',
    updatedAt: '',
    sample: true,
  },
  role: {
    id: 'scout',
    name: 'Scout',
    description: 'Fixture',
    runtime: 'demo',
    model: '',
    enabled: true,
    instructions: 'Fixture',
  },
  profile: [],
  directory: process.cwd(),
  mcp: { command: '', args: [], env: {} },
  signal,
  onMessage: vi.fn(),
});
const chatContext = (signal?: AbortSignal): ChatContext => ({
  ...context(signal),
  card: null,
  messages: [],
  request: 'Say hello.',
});
const fastDelay = (_milliseconds: number, signal: AbortSignal) =>
  setTimeout(0, undefined, { signal });

it('cancels a fast reply between chunks without emitting the complete reply', async () => {
  const controller = new AbortController();
  const onReply = vi.fn((_reply: string) => controller.abort());
  await expect(
    createDemo({ delay: fastDelay }).chat({ ...chatContext(controller.signal), onReply }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(onReply).toHaveBeenCalledTimes(1);
  expect(onReply.mock.calls[0]![0]).toHaveLength(32);
});

it('retains abortable default delays for chats and workflows', async () => {
  const controller = new AbortController();
  controller.abort();
  const adapter = createDemo();
  await expect(adapter.chat(chatContext(controller.signal))).rejects.toMatchObject({
    name: 'AbortError',
  });
  await expect(adapter.run(context(controller.signal))).rejects.toMatchObject({
    name: 'AbortError',
  });
});
