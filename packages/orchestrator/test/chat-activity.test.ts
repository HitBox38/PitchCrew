import { adapters } from '@pitchcrew/adapters';
import type { ChatContext, Run, RunContext } from '@pitchcrew/core';
import { afterEach, expect, it, vi } from 'vitest';
import { packet } from '../../board/test/fixtures/packet.ts';
import { cleanup, confirmFixtureApplication, finish, setup } from './helpers/daemon.ts';

afterEach(cleanup);

it('streams bounded activity, preserves outcomes on replay and keeps private payloads out of the timeline', async () => {
  let context!: ChatContext;
  let complete!: () => void;
  vi.spyOn(adapters.demo, 'chat').mockImplementation((turn) => {
    context = turn;
    return new Promise((resolve) => {
      complete = () => resolve({ reply: 'Here is the answer.' });
    });
  });
  const { daemon, request } = await setup();
  const { result: run } = await request<Run>('/roles/scout/chat', 'POST', {
    content: 'Check my profile.',
  });
  await vi.waitFor(() => expect(context).toBeDefined());
  const token = [...daemon.service.capabilities.keys()][0];
  context.onActivity!({
    id: 'thinking',
    kind: 'reasoning',
    label: 'Thinking',
    text: 'private reasoning',
    status: 'completed',
  });
  context.onActivity!({
    id: 'update',
    kind: 'commentary',
    label: 'Progress update',
    text: 'Checking requirements.',
    status: 'completed',
  });
  await daemon.service.agentCall(token, 'profile', { private: 'private arguments' });
  await expect(
    daemon.service.agentCall(token, 'unrecognized_private_tool_name', { secret: 'private secret' }),
  ).rejects.toThrow('not allowed');
  for (let i = 0; i < 8; i++)
    await daemon.service.agentCall(token, 'report_progress', { content: `Public update ${i}` });
  await expect(
    daemon.service.agentCall(token, 'report_progress', { content: 'One too many' }),
  ).rejects.toThrow('Eight');
  const live = daemon.service.chatState().activityRuns!.find((item) => item.id === run.id)!;
  // Finished steps read in the tense of their outcome; an unknown action never echoes its name.
  expect(live.activity).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'tool',
        tool: 'read',
        label: 'Read profile',
        status: 'completed',
        finishedAt: expect.any(String),
      }),
      expect.objectContaining({
        kind: 'tool',
        tool: 'other',
        label: "Couldn't use a crew tool",
        status: 'failed',
        error: 'This tool is not allowed.',
      }),
    ]),
  );
  expect(JSON.stringify(live.activity)).not.toContain('private');
  expect(daemon.service.board.get<Run>('run', run.id).activity).toBeUndefined();
  expect(daemon.service.board.list('message')).toHaveLength(1);
  complete();
  await finish(request, run.id);
  await vi.waitFor(() =>
    expect(daemon.service.board.get<Run>('run', run.id).activity).toBeDefined(),
  );
  daemon.service.board.rebuild();
  const saved = daemon.service.board.get<Run>('run', run.id);
  expect(saved.activity).toEqual(live.activity);
  expect(daemon.service.chatUpdate(false).activityRuns).toEqual([]);
  expect(daemon.service.chatState().activityRuns!.find((item) => item.id === run.id)?.status).toBe(
    'completed',
  );
  const count = saved.activity!.length;
  context.onActivity!({
    id: 'late',
    kind: 'commentary',
    label: 'Late update',
    text: 'Late',
    status: 'completed',
  });
  expect(daemon.service.board.get<Run>('run', run.id).activity).toHaveLength(count);
});

it('retains interrupted steps after user cancellation and rejects late activity', async () => {
  let context!: ChatContext;
  vi.spyOn(adapters.demo, 'chat').mockImplementation(async (turn) => {
    context = turn;
    turn.onActivity!({ id: 'tool', kind: 'tool', label: 'Reading profile', status: 'running' });
    await new Promise<void>((resolve) =>
      turn.signal.addEventListener('abort', () => resolve(), { once: true }),
    );
    return { reply: 'Late answer' };
  });
  const { daemon, request } = await setup();
  const { result: run } = await request<Run>('/roles/scout/chat', 'POST', { content: 'Check' });
  await vi.waitFor(() => expect(context).toBeDefined());
  await request(`/runs/${run.id}/cancel`, 'POST');
  await vi.waitFor(() =>
    expect(daemon.service.board.get<Run>('run', run.id).activity).toBeDefined(),
  );
  const saved = daemon.service.board.get<Run>('run', run.id);
  expect(saved.status).toBe('cancelled');
  expect(saved.activity![0]).toMatchObject({
    status: 'interrupted',
    finishedAt: expect.any(String),
  });
  context.onActivity!({
    id: 'late',
    kind: 'commentary',
    label: 'Late',
    text: 'Late',
    status: 'completed',
  });
  expect(daemon.service.chatUpdate(false).activityRuns).toEqual([]);
});

it('streams transient live phases through startup, MCP bootstrap and tool completions', async () => {
  let context!: ChatContext;
  let complete!: () => void;
  vi.spyOn(adapters.demo, 'chat').mockImplementation((turn) => {
    context = turn;
    return new Promise((resolve) => {
      complete = () => resolve({ reply: 'Done.' });
    });
  });
  const { daemon, request } = await setup();
  const { result: run } = await request<Run>('/roles/scout/chat', 'POST', {
    content: 'Quick check.',
  });
  await vi.waitFor(() => expect(context).toBeDefined());
  const liveRun = () =>
    daemon.service.chatUpdate(false).activityRuns?.find((item) => item.id === run.id);
  expect(liveRun()?.message).toBe('Starting runtime…');
  expect(liveRun()?.activity).toBeUndefined();
  const token = [...daemon.service.capabilities.keys()][0];
  await daemon.service.agentCall(token, 'connector_access', {});
  expect(liveRun()?.message).toBe('Checking tool access…');
  context.onPhase!('Thinking…');
  expect(liveRun()?.message).toBe('Thinking…');
  complete();
  await finish(request, run.id);
  expect(daemon.service.board.get<Run>('run', run.id).activity).toBeUndefined();
  expect(daemon.service.chatUpdate(false).activityRuns).toEqual([]);
});

it('preserves live phase across non-tool completions and transitions after tools finish', async () => {
  let context!: ChatContext;
  let complete!: () => void;
  vi.spyOn(adapters.demo, 'chat').mockImplementation((turn) => {
    context = turn;
    return new Promise((resolve) => {
      complete = () => resolve({ reply: 'Done.' });
    });
  });
  const { daemon, request } = await setup();
  const { result: run } = await request<Run>('/roles/scout/chat', 'POST', {
    content: 'Check profile.',
  });
  await vi.waitFor(() => expect(context).toBeDefined());
  const liveRun = () =>
    daemon.service.chatUpdate(false).activityRuns?.find((item) => item.id === run.id);
  context.onPhase!('Thinking…');
  context.onActivity!({
    id: 'note-1',
    kind: 'commentary',
    label: 'Progress update',
    text: 'Checking your profile.',
    status: 'completed',
  });
  expect(liveRun()?.message).toBe('Thinking…');
  const token = [...daemon.service.capabilities.keys()][0];
  await daemon.service.agentCall(token, 'profile', {});
  expect(liveRun()?.message).toBe('Waiting for response…');
  complete();
  await finish(request, run.id);
});

it('streams live phases, thinking and MCP tool steps for workflow runs without generic startup updates', async () => {
  const { daemon, request } = await setup();
  await request('/profile', 'PUT', { name: 'profile.md', content: 'Built React interfaces.' });
  const card = daemon.service.createCard({ company: 'Fictional Stream', title: 'Engineer' });
  daemon.service.moveCard(card.id, 'shortlisted');
  await confirmFixtureApplication(request, card.id);
  let context!: RunContext;
  let complete!: () => void;
  vi.spyOn(adapters.demo, 'run').mockImplementation((turn) => {
    context = turn;
    return new Promise((resolve) => {
      complete = () => resolve({ role: 'writer', packet });
    });
  });
  const { result: run } = await request<Run>(`/cards/${card.id}/run`, 'POST', { roleId: 'writer' });
  await vi.waitFor(() => expect(context).toBeDefined());
  const liveRun = () =>
    daemon.service.chatUpdate(false).activityRuns?.find((item) => item.id === run.id);
  expect(liveRun()?.message).toBe('Starting runtime…');
  expect(liveRun()?.activity).toBeUndefined();
  context.onMessage('Agent started. Preparing a reply…');
  expect(liveRun()?.activity).toBeUndefined();
  expect(liveRun()?.message).toBe('Starting runtime…');
  context.onPhase!('Connected. Waiting for response…');
  expect(liveRun()?.message).toBe('Connected. Waiting for response…');
  context.onActivity!({
    id: 'thinking-1',
    kind: 'reasoning',
    label: 'Thinking',
    status: 'running',
  });
  expect(liveRun()?.activity).toEqual([
    expect.objectContaining({ id: 'thinking-1', kind: 'reasoning', status: 'running' }),
  ]);
  context.onActivity!({
    id: 'thinking-1',
    kind: 'reasoning',
    label: 'Thinking',
    status: 'completed',
  });
  const token = [...daemon.service.capabilities.keys()][0];
  await daemon.service.agentCall(token, 'profile', {});
  expect(liveRun()?.activity).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'thinking-1', kind: 'reasoning', status: 'completed' }),
      expect.objectContaining({
        kind: 'tool',
        tool: 'read',
        label: 'Read profile',
        status: 'completed',
      }),
    ]),
  );
  expect(liveRun()?.message).toBe('Waiting for response…');
  context.onPhase!('Writing response…');
  expect(liveRun()?.message).toBe('Writing response…');
  complete();
  await finish(request, run.id);
  await vi.waitFor(() =>
    expect(daemon.service.board.get<Run>('run', run.id).activity).toBeDefined(),
  );
  const saved = daemon.service.board.get<Run>('run', run.id);
  expect(saved.activity?.map((entry) => entry.label)).toEqual(['Thinking', 'Read profile']);
  expect(JSON.stringify(saved.activity)).not.toContain('Agent started');
});
