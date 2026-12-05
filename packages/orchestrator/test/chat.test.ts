import { confirmFixtureApplication } from './helpers/daemon.ts';
import { adapters } from '@pitchcrew/adapters';
import { Board, messageHistoryRevision, workspaceMessages } from '@pitchcrew/board';
import type {
  Approval,
  Card,
  ChatContext,
  ChatMessage,
  ChatStreamState,
  Run,
  Snapshot,
  UserInputRequest,
} from '@pitchcrew/core';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readChatStream } from '../../ui/src/chat-stream.ts';
import { snapshotRevision } from '../src/crew/snapshot-revision.ts';
import { registerSnapshot } from '../src/http/snapshot.ts';
import { workspaceUserInputs } from '../src/crew/workspace-projection.ts';
import { cachedWorkspaceMessages } from '../src/crew/workspace-sections.ts';
import { cleanup, finish, setup, waitForSnapshot } from './helpers/daemon.ts';
import {
  chatStreams,
  closeCrewContexts,
  crewContext,
  type StreamFrame,
} from './helpers/workspace-stream.ts';

vi.mock('@pitchcrew/board', async (original) => {
  const actual = await original<typeof import('@pitchcrew/board')>();
  return { ...actual, messageHistoryRevision: vi.fn(actual.messageHistoryRevision) };
});

const holdDemoChats = (contents: string[]) => {
  const gates = new Map<string, { pending: Promise<void>; release: () => void }>();
  for (const content of contents) {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    gates.set(content, { pending, release });
  }
  const originalChat = adapters.demo.chat;
  vi.spyOn(adapters.demo, 'chat').mockImplementation(async (context) => {
    const gate = gates.get(context.request ?? '');
    if (gate) {
      context.signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const abort = () => reject(context.signal.reason);
        context.signal.addEventListener('abort', abort, { once: true });
        void gate.pending.then(() => {
          context.signal.removeEventListener('abort', abort);
          resolve();
        });
      });
    }
    return originalChat(context);
  });
  return (content: string) => gates.get(content)!.release();
};

afterEach(cleanup);
describe('agent conversations and crew actions', () => {
  it('streams user and agent follow-up replies, restores previews on reconnect and saves only final text', async () => {
    const turns: { context: ChatContext; complete: (reply: string) => void }[] = [];
    vi.spyOn(adapters.demo, 'chat').mockImplementation(
      (context) =>
        new Promise((resolve) => {
          turns.push({ context, complete: (reply) => resolve({ reply }) });
        }),
    );
    const { daemon, request, cookie } = await setup();
    const states: ChatStreamState[] = [];
    const streams: { controller: AbortController; done: Promise<void> }[] = [];
    const connect = async () => {
      const controller = new AbortController();
      const response = await fetch(`${daemon.url}/api/chat/stream`, {
        signal: controller.signal,
        headers: { cookie, 'x-pitchcrew-client': 'ui' },
      });
      expect(response.headers.get('content-type')).toContain('text/event-stream');
      const done = readChatStream(response.body!, (state) => states.push(state)).catch((error) => {
        if (!controller.signal.aborted) throw error;
      });
      streams.push({ controller, done });
      return controller;
    };
    try {
      const firstConnection = await connect();
      await vi.waitFor(() => expect(states).toHaveLength(1));
      expect(states[0]).toEqual({
        messages: [],
        streamingMessages: [],
        userInputs: [],
        activityRuns: [],
      });
      const { result: root } = await request<Run>('/roles/scout/chat', 'POST', {
        content: 'Help me.',
      });
      await vi.waitFor(() => expect(turns).toHaveLength(1));
      turns[0].context.onPhase!('Thinking…');
      await vi.waitFor(() =>
        expect(states.at(-1)?.activityRuns?.find((item) => item.id === root.id)?.message).toBe(
          'Thinking…',
        ),
      );
      turns[0].context.onReply!('A partial reply');
      await vi.waitFor(() =>
        expect(states.at(-1)?.streamingMessages[0]?.content).toBe('A partial reply'),
      );
      const preview = states.at(-1)!.streamingMessages[0];
      expect(preview).toMatchObject({
        from: 'scout',
        to: 'user',
        threadId: 'scout',
        runId: root.id,
      });
      expect(daemon.service.board.list('message')).toHaveLength(1);
      const token = [...daemon.service.capabilities.keys()][0];
      expect(JSON.stringify(await daemon.service.agentCall(token, 'messages', {}))).not.toContain(
        'A partial reply',
      );
      expect((await request<Snapshot>('/snapshot')).result.streamingMessages).toEqual([preview]);
      firstConnection.abort();
      await connect();
      await vi.waitFor(() => expect(states.at(-1)?.streamingMessages[0]?.id).toBe(preview.id));
      await daemon.service.agentCall(token, 'message', {
        roleId: 'writer',
        content: 'Help Scout with a reply.',
      });
      turns[0].complete('The validated final reply');
      await vi.waitFor(() => expect(turns).toHaveLength(2));
      turns[1].context.onReply!('Writer is responding');
      await vi.waitFor(() => expect(states.at(-1)?.streamingMessages[0]?.from).toBe('writer'));
      const crewPreview = states.at(-1)!.streamingMessages[0];
      expect(crewPreview).toMatchObject({
        from: 'writer',
        to: 'scout',
        threadId: expect.any(String),
        content: 'Writer is responding',
      });
      expect(states.at(-1)!.messages.find((message) => message.id === preview.id)?.content).toBe(
        'The validated final reply',
      );
      expect(states.at(-1)!.messages.some((message) => message.content === 'A partial reply')).toBe(
        false,
      );
      turns[1].complete('Writer’s final response');
      await vi.waitFor(() => {
        expect(states.at(-1)?.streamingMessages).toEqual([]);
        expect(
          states.at(-1)?.messages.find((message) => message.id === crewPreview.id)?.content,
        ).toBe('Writer’s final response');
      });
      await waitForSnapshot(request, (snapshot) =>
        snapshot.runs.every((run) => run.status === 'completed'),
      );
      turns[1].context.onReply!('Late text after completion');
      expect(daemon.service.chatState().streamingMessages).toEqual([]);
      daemon.service.board.rebuild();
      const snapshot = (await request<Snapshot>('/snapshot')).result;
      expect(snapshot.streamingMessages).toEqual([]);
      expect(
        snapshot.messages.filter(
          (message) => message.id === preview.id || message.id === crewPreview.id,
        ),
      ).toHaveLength(2);
      expect(
        snapshot.events.some(
          (event) =>
            event.kind === 'message' &&
            ['A partial reply', 'Writer is responding'].includes(
              (event.data as { content: string }).content,
            ),
        ),
      ).toBe(false);
    } finally {
      for (const turn of turns) turn.complete('Cleanup');
      for (const { controller } of streams) controller.abort();
      await Promise.all(streams.map(({ done }) => done));
    }
  });

  it.each(['cancelled', 'failed'] as const)(
    'clears unfinished %s replies and ignores late text',
    async (status) => {
      let context!: ChatContext;
      let complete!: () => void;
      vi.spyOn(adapters.demo, 'chat').mockImplementation(async (input) => {
        context = input;
        input.onReply!('Unfinished reply');
        await new Promise<void>((resolve) => {
          complete = resolve;
        });
        input.onReply!('Late text');
        return { reply: status === 'failed' ? '' : 'Late final text' };
      });
      const { daemon, request } = await setup();
      const { result: run } = await request<Run>('/roles/scout/chat', 'POST', {
        content: 'Start a turn.',
      });
      await vi.waitFor(() => expect(complete).toBeDefined());
      expect(daemon.service.chatState().streamingMessages[0]?.content).toBe('Unfinished reply');
      if (status === 'cancelled') {
        await request(`/runs/${run.id}/cancel`, 'POST');
        expect(daemon.service.chatState().streamingMessages).toEqual([]);
        context.onReply!('Late text after cancellation');
        expect(daemon.service.chatState().streamingMessages).toEqual([]);
      }
      complete();
      const snapshot = await waitForSnapshot(request, (state) => state.runs[0].status === status);
      expect(snapshot.streamingMessages).toEqual([]);
      expect(snapshot.messages.map((message) => message.from)).toEqual(['user', 'system']);
    },
  );

  it('protects the live stream with the same session, client and origin checks as snapshots', async () => {
    const { daemon, cookie } = await setup();
    const deniedHeaders: Record<string, string>[] = [
      { 'x-pitchcrew-client': 'ui' },
      { cookie },
      { cookie, 'x-pitchcrew-client': 'ui', origin: 'https://example.invalid' },
      { cookie, 'x-pitchcrew-client': 'ui', 'sec-fetch-site': 'cross-site' },
    ];
    for (const headers of deniedHeaders) {
      const response = await fetch(`${daemon.url}/api/chat/stream`, { headers });
      expect(response.status).toBe(403);
      await response.body?.cancel();
    }
  });

  it('persists role chats without a job/profile, isolates conversations, and rejects overlapping sends', async () => {
    const content = 'Help me understand your role.';
    const competingContent = 'A competing message.';
    const release = holdDemoChats([content, competingContent]);
    const { daemon, request } = await setup();
    const results = await Promise.all([
      request<Run>('/roles/scout/chat', 'POST', { content }),
      request<Run>('/roles/scout/chat', 'POST', { content: competingContent }),
    ]);
    expect(results.map((r) => r.response.status).sort()).toEqual([202, 400]);
    const run = results.find((r) => r.response.status === 202)!.result;
    expect(run).toMatchObject({ mode: 'chat', cardId: null, roleId: 'scout' });
    const token = [...daemon.service.capabilities.keys()][0];
    expect(
      (await request('/agent', 'POST', { action: 'card' }, { authorization: `Bearer ${token}` }))
        .response.status,
    ).toBe(400);
    expect(
      (await request('/roles/writer/chat', 'POST', { content: 'Private writer context.' })).response
        .status,
    ).toBe(202);
    const context = await daemon.service.agentCall(token, 'messages', {});
    expect(context.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ content: 'Help me understand your role.' }),
      ]),
    );
    expect(context.messages).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ content: 'Private writer context.' })]),
    );
    release(content);
    release(competingContent);
    const snapshot = await finish(request, run.id);
    expect(snapshot.messages.filter((m) => m.threadId === 'scout')).toHaveLength(2);
    expect(snapshot.messages.find((m) => m.from === 'scout')?.content).toContain('demo reply');
    await waitForSnapshot(request, (s) => s.runs.every((r) => r.status !== 'running'));
    daemon.service.board.rebuild();
    expect((await request<Snapshot>('/snapshot')).result.messages).toHaveLength(4);
    await expect(daemon.service.agentCall(token, 'messages', {})).rejects.toThrow('expired');
    expect(
      (await request('/roles/scout/chat', 'POST', { content: 'bad thread', threadId: 'writer' }))
        .response.status,
    ).toBe(400);
  });

  it('uses scoped tools for visible messages, self-invocation, workflow handoffs and approved role changes', async () => {
    const rootMessage = 'Shortlist this job and coordinate a draft and review.';
    const disabledMessage = 'Try a disabled capability.';
    const revisionMessage = 'Request revision.';
    const release = holdDemoChats([rootMessage, disabledMessage, revisionMessage]);
    const { daemon, request, directory } = await setup();
    await request('/profile', 'PUT', {
      name: 'profile.md',
      content: '# Example Candidate\n\n- Built React interfaces.',
    });
    const { result: card } = await request<Card>('/cards', 'POST', {
      company: 'Fixture Co',
      title: 'React Engineer',
    });
    await confirmFixtureApplication(request, card.id);
    const { result: other } = await request<Card>('/cards', 'POST', {
      company: 'Other Fixture',
      title: 'Engineer',
    });
    const { result: run } = await request<Run>('/roles/scout/chat', 'POST', {
      content: rootMessage,
      cardId: card.id,
    });
    const token = [...daemon.service.capabilities.keys()][0];
    const agent = <T>(body: unknown) =>
      request<T>('/agent', 'POST', body, { authorization: `Bearer ${token}` });
    expect(
      (
        await agent({
          action: 'workflow',
          state: 'shortlisted',
          reason: 'A strong match for this profile.',
          cardId: other.id,
        })
      ).response.status,
    ).toBe(200);
    expect(daemon.service.board.get<Card>('card', other.id).state).toBe('shortlisted');
    expect(daemon.service.board.get<Card>('card', card.id).state).toBe('lead');
    await daemon.service.agentCall(token, 'workflow', {
      state: 'shortlisted',
      reason: 'Shortlist the attached job too.',
    });
    const proposalResult = await agent<{ proposal: import('@pitchcrew/core').RoleProposal }>({
      action: 'propose',
      reason: 'Focus future evaluations on accessibility.',
      changes: {
        instructions: 'Evaluate accessibility roles first.',
        capabilities: { messageAgents: true, invokeAgents: false, manageWorkflow: false },
      },
    });
    expect(proposalResult.response.status).toBe(200);
    const proposal = proposalResult.result.proposal;
    expect(
      daemon.service.board.get<import('@pitchcrew/core').Role>('role', 'scout').instructions,
    ).not.toBe(proposal.changes.instructions);
    expect(
      (await request(`/proposals/${proposal.id}/decide`, 'POST', { approved: true })).response
        .status,
    ).toBe(400);
    const writerInvoke = await agent<{ delivered?: boolean; note?: string }>({
      action: 'invoke',
      roleId: 'writer',
      mode: 'workflow',
      content: 'Draft a source-backed packet.',
    });
    expect(writerInvoke.response.status).toBe(200);
    // Workflow content never reaches the isolated run, so the agent is told how to route corrections.
    expect(writerInvoke.result).toMatchObject({ delivered: false });
    expect(writerInvoke.result.note).toContain('writing_correct');
    expect(
      (
        await agent({
          action: 'invoke',
          roleId: 'reviewer',
          mode: 'workflow',
          content: 'Review the writer’s packet.',
        })
      ).response.status,
    ).toBe(200);
    expect(
      (
        await agent({
          action: 'message',
          roleId: 'reviewer',
          content: 'Tell me how you check evidence.',
        })
      ).response.status,
    ).toBe(200);
    const chatInvoke = await agent<{ delivered?: boolean }>({
      action: 'invoke',
      roleId: 'scout',
      mode: 'chat',
      content: 'Summarize your plan.',
    });
    expect(chatInvoke.response.status).toBe(200);
    expect(chatInvoke.result.delivered).toBeUndefined();
    release(rootMessage);
    const snapshot = await waitForSnapshot(
      request,
      (s) => s.tasks.length === 4 && s.tasks.every((t) => t.status === 'completed'),
    );
    expect(snapshot.cards.find((c) => c.id === card.id)?.state).toBe('agreed');
    expect(snapshot.tasks.every((t) => t.rootRunId === run.id && t.cardId === card.id)).toBe(true);
    expect(snapshot.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          threadId: expect.any(String),
          from: 'scout',
          to: 'reviewer',
          content: 'Tell me how you check evidence.',
        }),
        expect.objectContaining({ threadId: expect.any(String), from: 'reviewer', to: 'scout' }),
        expect.objectContaining({ threadId: 'scout', from: 'scout', to: 'scout' }),
      ]),
    );
    const decisions = await Promise.all([
      request(`/proposals/${proposal.id}/decide`, 'POST', { approved: true }),
      request(`/proposals/${proposal.id}/decide`, 'POST', { approved: true }),
    ]);
    expect(decisions.map((r) => r.response.status).sort()).toEqual([200, 400]);
    expect(await readFile(join(directory, 'roles/scout/AGENTS.md'), 'utf8')).toContain(
      'Evaluate accessibility roles first.',
    );
    const { result: next } = await request<Run>('/roles/scout/chat', 'POST', {
      content: disabledMessage,
      cardId: card.id,
    });
    const nextToken = [...daemon.service.capabilities.entries()].find(
      ([, c]) => c.runId === next.id,
    )![0];
    await expect(
      daemon.service.agentCall(nextToken, 'invoke', {
        roleId: 'writer',
        content: 'Try',
        mode: 'workflow',
      }),
    ).rejects.toThrow('disabled');
    const approval = daemon.service.board.requestApproval(card.id);
    daemon.service.board.decideApproval(approval.id, true);
    await expect(
      daemon.service.agentCall(nextToken, 'workflow', {
        state: 'changes_requested',
        reason: 'Revise it.',
      }),
    ).rejects.toThrow('disabled');
    release(disabledMessage);
    await finish(request, next.id);
    const { result: reviewerChat } = await request<Run>('/roles/reviewer/chat', 'POST', {
      content: revisionMessage,
      cardId: card.id,
    });
    const reviewerToken = [...daemon.service.capabilities.entries()].find(
      ([, c]) => c.runId === reviewerChat.id,
    )![0];
    const feedback = ['Connect the React experience in the cover letter to the job requirements.'];
    await daemon.service.agentCall(reviewerToken, 'workflow', {
      state: 'changes_requested',
      reason: 'Personalize the letter.',
      review: { feedback },
    });
    const revision = daemon.service.board.get<Card>('card', card.id);
    expect(revision).toMatchObject({
      state: 'changes_requested',
      feedback,
    });
    expect(revision.packetReview).toBeUndefined();
    expect(daemon.service.board.get<Approval>('approval', approval.id).status).toBe('rejected');
    await expect(daemon.service.exportPacket(approval.id)).rejects.toThrow('needs a fresh review');
    release(revisionMessage);
    await finish(request, reviewerChat.id);
  });

  it('queues more than six follow-ups and cancels the chain without launching queued work', async () => {
    const content = 'Plan a discussion.';
    holdDemoChats([content]);
    const { daemon, request } = await setup();
    const { result: run } = await request<Run>('/roles/scout/chat', 'POST', {
      content,
    });
    const token = [...daemon.service.capabilities.keys()][0];
    for (let i = 0; i < 8; i++)
      await daemon.service.agentCall(token, 'invoke', {
        roleId: 'scout',
        content: `Follow-up ${i}`,
        mode: 'chat',
      });
    await daemon.service.agentCall(token, 'message', {
      roleId: 'writer',
      content: 'Another follow-up',
    });
    await request(`/runs/${run.id}/cancel`, 'POST');
    await expect(daemon.service.agentCall(token, 'messages', {})).rejects.toThrow('expired');
    const snapshot = await waitForSnapshot(request, (s) =>
      s.runs.every((r) => r.status !== 'running'),
    );
    expect(snapshot.runs).toHaveLength(1);
    expect(snapshot.runs[0].status).toBe('cancelled');
    expect(snapshot.tasks).toHaveLength(9);
    expect(snapshot.tasks.every((t) => t.rootRunId === run.id)).toBe(true);
    expect(snapshot.tasks.every((t) => t.status === 'cancelled')).toBe(true);
    expect(snapshot.messages.some((m) => m.from === 'scout' && m.to === 'user')).toBe(false);
  });

  it('recovers interrupted chats and queued invocations on startup', async () => {
    const { daemon } = await setup();
    daemon.service.board.record(
      'run',
      {
        id: 'interrupted-chat',
        cardId: null,
        roleId: 'scout',
        runtime: 'demo',
        mode: 'chat',
        status: 'running',
        message: '',
        startedAt: '',
        finishedAt: null,
      },
      'scout',
      'Fixture interrupted chat',
    );
    daemon.service.board.record(
      'task',
      {
        id: 'interrupted-task',
        parentRunId: 'interrupted-chat',
        rootRunId: 'interrupted-chat',
        roleId: 'writer',
        cardId: null,
        mode: 'chat',
        trigger: 'message',
        threadId: 'crew',
        content: 'Retry safely',
        status: 'queued',
        runId: null,
        error: '',
        createdAt: '',
      },
      'scout',
      'Fixture interrupted task',
    );
    await daemon.service.initialize(false);
    const snapshot = await daemon.service.snapshot();
    expect(snapshot.runs[0].status).toBe('failed');
    expect(snapshot.tasks[0].status).toBe('failed');
    expect(daemon.service.controllers.size).toBe(0);
  });
});
it('runs more than six recursive self-invocations across descendant chat turns', async () => {
  const { request } = await setup();
  const followUps = 10;
  let turnCount = 0;
  vi.spyOn(adapters.demo, 'chat').mockImplementation(async (context) => {
    if (turnCount++ >= followUps) return { reply: 'Finished the fixture discussion.' };
    const response = await fetch(`${context.mcp.env.PITCHCREW_DAEMON_URL}/api/agent`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${context.mcp.env.PITCHCREW_RUN_TOKEN}`,
      },
      body: JSON.stringify({
        action: 'invoke',
        roleId: context.role.id,
        mode: 'chat',
        content: 'Continue the fixture discussion.',
      }),
    });
    const result = (await response.json()) as { error?: string };
    return { reply: response.ok ? 'Queued the next fixture turn.' : result.error! };
  });
  const { result: root } = await request<Run>('/roles/scout/chat', 'POST', {
    content: 'Start a recursive fixture.',
  });
  const snapshot = await waitForSnapshot(
    request,
    (s) =>
      s.runs.length === followUps + 1 &&
      s.runs.every((r) => r.status === 'completed') &&
      s.tasks.every((t) => t.status === 'completed'),
  );
  expect(snapshot.tasks).toHaveLength(followUps);
  expect(snapshot.tasks.every((t) => t.rootRunId === root.id)).toBe(true);
  expect(snapshot.messages.at(-1)?.content).toBe('Finished the fixture discussion.');
});

describe('workspace stream frames', () => {
  afterEach(closeCrewContexts);
  const streams = async () => {
    const context = await crewContext('pitchcrew-stream-frames-');
    const { open, publish } = chatStreams(context);
    const message = (content: string) =>
      context.board.record(
        'message',
        {
          id: randomUUID(),
          threadId: 'scout',
          from: 'scout',
          to: 'user',
          content,
          cardId: null,
          runId: null,
          createdAt: new Date().toISOString(),
        } satisfies ChatMessage,
        'scout',
        'Fixture',
      );
    const question = () =>
      context.board.record(
        'user_input',
        {
          id: randomUUID(),
          threadId: 'scout',
          sourceThreadId: 'scout',
          roleId: 'scout',
          runId: randomUUID(),
          messageId: randomUUID(),
          cardId: null,
          question: 'Fictional question',
          reason: '',
          continuationNotes: 'Fictional private notes',
          options: [],
          multiSelect: false,
          createdAt: new Date().toISOString(),
          status: 'pending',
        } satisfies UserInputRequest,
        'scout',
        'Fixture',
      );
    const job = () =>
      context.board.createCard({
        company: 'Fictional',
        title: 'Designer',
        description: '',
        location: '',
        salary: '',
        url: '',
        tags: [],
      });
    return { context, open, publish, message, question, job };
  };
  const sections = ['messages', 'notificationMessages', 'messageHistory', 'userInputs'];
  const carried = (frame: StreamFrame | undefined) =>
    sections.filter((key) => key in (frame ?? {}));

  it('labels streamed previews with the transcript revision of the same read', async () => {
    const { context, open, publish, message } = await streams();
    const actual = await vi.importActual<typeof import('@pitchcrew/board')>('@pitchcrew/board');
    const app = Fastify();
    registerSnapshot(app, {
      snapshot: (options) => context.snapshot(options),
      snapshotRevision: (options) => snapshotRevision(context, options),
    });
    const other = new Board(join(context.directory, 'pitchcrew.db'));
    try {
      const stream = open();
      message('Fictional first reply');
      // Another connection commits a reply between the previews' read and the revision's.
      vi.mocked(messageHistoryRevision).mockImplementationOnce((board) => {
        other.record(
          'message',
          {
            id: randomUUID(),
            threadId: 'scout',
            from: 'scout',
            to: 'user',
            content: 'Fictional external reply',
            cardId: null,
            runId: null,
            createdAt: new Date().toISOString(),
          } satisfies ChatMessage,
          'scout',
          'Fixture',
        );
        return actual.messageHistoryRevision(board);
      });
      publish(true);
      const frame = stream.frames.at(-1) as Pick<Snapshot, 'messages' | 'messageHistory'>;
      expect(JSON.stringify(frame.messages)).toContain('Fictional first reply');
      expect(JSON.stringify(frame.messages)).not.toContain('Fictional external reply');
      const poll = (await app.inject({ url: '/api/snapshot?view=workspace' })).json<Snapshot>();
      expect(JSON.stringify(poll.messages)).toContain('Fictional external reply');
      // The renderer keeps streamed fields unless a poll's transcript head is newer (chat-state.ts).
      const head = (revision: string) => Number(revision.split(':')[0]);
      expect(head(poll.messageHistory!.revision)).toBeGreaterThan(
        head(frame.messageHistory!.revision),
      );
      stream.emit('close');
    } finally {
      other.close();
      await app.close();
    }
  });

  it('starts complete, then carries only changed sections with empty continuation notes', async () => {
    const { context, open, publish, message, question, job } = await streams();
    message('Fictional first');
    question();
    const stream = open();
    const [first] = stream.frames;
    const uncached = workspaceMessages(context.board);
    expect(first).toEqual(
      JSON.parse(
        JSON.stringify({
          streamingMessages: context.chatUpdate(false).streamingMessages,
          activityRuns: [],
          ...uncached,
          userInputs: workspaceUserInputs(context.board),
        }),
      ),
    );
    expect((first!.userInputs as UserInputRequest[])[0]!.continuationNotes).toBe('');

    // A status publish carries no sections.
    publish(false);
    expect(Object.keys(stream.frames[1]!)).toEqual(['streamingMessages']);
    // A request-like publish carries only the newer transcript revision.
    job();
    publish(true);
    expect(carried(stream.frames[2])).toEqual(['messageHistory']);
    const history = stream.frames[2]!.messageHistory as { revision: string };
    expect(history.revision).not.toBe(uncached.messageHistory!.revision);
    // A message publish carries the message sections, but not unchanged questions.
    message('Fictional second');
    publish(true);
    expect(carried(stream.frames[3])).toEqual(
      expect.arrayContaining(['messages', 'messageHistory']),
    );
    expect(stream.frames[3]).not.toHaveProperty('userInputs');
    expect((stream.frames[3]!.messages as ChatMessage[]).map((m) => m.content)).toContain(
      'Fictional second',
    );
    stream.emit('close');
  });

  it('serializes one build for every stream and resends nothing a blocked write already took', async () => {
    const { context, open, publish, message, question, job } = await streams();
    const quick = open();
    const slow = open();
    const stringify = vi.spyOn(JSON, 'stringify');
    message('Fictional shared');
    publish(true);
    // Both streams sent the same cached section, serialized once.
    const { messages } = cachedWorkspaceMessages(context.board);
    expect(stringify.mock.calls.filter(([value]) => value === messages)).toHaveLength(1);
    stringify.mockRestore();
    expect(quick.frames[1]!.messages).toEqual(JSON.parse(JSON.stringify(messages)));
    expect(slow.frames[1]!.messages).toEqual(quick.frames[1]!.messages);

    // The slow client's socket buffers this frame, so later changes coalesce until drain.
    slow.accept = false;
    message('Fictional buffered');
    publish(true);
    expect(carried(slow.frames[2])).toEqual(expect.arrayContaining(['messages']));
    job();
    publish(true);
    question();
    publish(true);
    expect(slow.frames).toHaveLength(3);
    expect(quick.frames).toHaveLength(5);
    slow.accept = true;
    slow.emit('drain');
    vi.advanceTimersByTime(40);
    expect(slow.frames).toHaveLength(4);
    // The buffered frame already carried the messages; the coalesced one carries only what changed.
    expect(carried(slow.frames[3])).toEqual(['messageHistory', 'userInputs']);
    expect(slow.frames[3]!.messageHistory).toEqual(quick.frames[4]!.messageHistory);
    quick.emit('close');
    slow.emit('close');
  });

  it('keeps the full stream unchanged', async () => {
    const { context, open, publish, message, question } = await streams();
    message('Fictional full');
    question();
    const stream = open({});
    expect(stream.frames[0]).toEqual(JSON.parse(JSON.stringify(context.chatUpdate(true))));
    publish(false);
    const { activityRuns: _, ...update } = context.chatUpdate(false);
    expect(stream.frames[1]).toEqual(JSON.parse(JSON.stringify(update)));
    message('Fictional full update');
    publish(true);
    expect(stream.frames[2]).toEqual(JSON.parse(JSON.stringify(context.chatUpdate(true))));
    stream.emit('close');
  });
});
