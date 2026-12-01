import { Board, digestPacket, saveApplicationContext } from '@pitchcrew/board';
import { adapters } from '@pitchcrew/adapters';
import {
  cardInput,
  type AgentTask,
  type Card,
  type ChatRequest,
  type ComputerApproval,
  type Run,
  type UserInputRequest,
} from '@pitchcrew/core';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { reviewFixturePacket } from '../../board/test/fixtures/application-context.ts';
import { packet } from '../../board/test/fixtures/packet.ts';
import { createDaemon } from '../src/server.ts';
import { cleanup, resources, setup, waitForSnapshot } from './helpers/daemon.ts';
import { heldTurns } from './helpers/held-turns.ts';

afterEach(cleanup);

const legacyExportWaits = [
  ['approved', 'Before exporting, please paste the export approval ID.'],
  ['queued follow-up', 'To export the packet I need you to provide the approval ID.'],
  ['exported', 'I need the export approval ID to continue.'],
] as const;

const reviewedFixture = async () => {
  const workspace = await setup(false, {
    browserLaunch: async () => ({
      validateApplicationValues: async () => {},
      snapshot: async () => ({
        url: 'https://example.com/apply',
        title: 'Fictional application',
        text: 'Submit',
        screenshot: '',
        digest: 'fixture-page',
      }),
      perform: vi.fn(),
      close: async () => {},
    }),
  });
  const { service } = workspace.daemon;
  await service.saveProfile('profile.md', '# Fictional candidate\n\nBuilt React interfaces.');
  const { board } = service;
  const card = board.createCard(
    cardInput.parse({
      company: 'Fictional Studio',
      title: 'Engineer',
      description: 'x'.repeat(9000),
    }),
  );
  board.record('card', { ...card, state: 'agreed', packet }, 'reviewer', 'Fictional review');
  const reviewed = reviewFixturePacket(board, card.id);
  const readJob = async () => (await service.externalCall('read_job', { cardId: card.id })).card;
  return { ...workspace, service, board, card, reviewed, readJob };
};

const fixture = async () => {
  const workspace = await reviewedFixture();
  return { ...workspace, approval: workspace.board.requestApproval(workspace.card.id) };
};

it.each(['agreed', 'awaiting_approval'] as const)(
  'lets the attached Reviewer create one pending request for a reviewed %s job',
  async (state) => {
    const { service, board, card, readJob } = await reviewedFixture();
    if (state === 'awaiting_approval') board.move(card.id, state, 'user');
    const run: Run = {
      id: randomUUID(),
      cardId: card.id,
      roleId: 'reviewer',
      runtime: 'demo',
      mode: 'chat',
      status: 'running',
      message: '',
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    const grant = (turn: Run) => {
      board.record('run', turn, turn.roleId, 'Fictional chat');
      service.capabilities.set(turn.id, {
        runId: turn.id,
        roleId: turn.roleId,
        cardId: turn.cardId,
      });
      return (action: string, data = {}) => service.agentCall(turn.id, action, data);
    };
    const call = grant(run);
    const outsider = grant({ ...run, id: randomUUID(), roleId: 'submitter' });
    const action = 'request_export_approval';
    const input = { input: { formats: [] } };
    expect(await readJob()).toHaveProperty('currentExportApproval', null);
    expect(await call(action)).toEqual({ approval: null });
    expect(await outsider('execution_access')).toHaveProperty('requestExportApproval', false);
    await expect(outsider(action, input)).rejects.toThrow('active Reviewer chat');
    expect(board.list('approval')).toEqual([]);

    const [first, second] = await Promise.all([call(action, input), call(action, input)]);
    expect(first).toEqual({ approval: { id: expect.any(String), status: 'pending' } });
    expect(second).toEqual(first);
    expect(await call(action)).toEqual(first);
    expect(await readJob()).toHaveProperty('currentExportApproval', first.approval);
    expect(await outsider('card', { input: { field: 'currentExportApproval' } })).toEqual({
      field: 'currentExportApproval',
      value: null,
    });
    expect(board.get<Card>('card', card.id).state).toBe('awaiting_approval');
    const [approval] = board.list<import('@pitchcrew/core').Approval>('approval');
    expect(board.list('approval')).toHaveLength(1);
    expect(approval).toMatchObject({ status: 'pending', decidedAt: null, artifacts: [] });
    await expect(service.exportPacket(approval.id)).rejects.toThrow(
      'An unused approval for this exact packet is required.',
    );
    expect(board.list('computer_approval')).toEqual([]);
    board.decideApproval(approval.id, false);
    expect(await call(action)).toEqual({ approval: null });
    expect(await readJob()).toHaveProperty('currentExportApproval', null);
    board.updateCard(
      card.id,
      { packet: { ...packet, resume: '# Unreviewed draft' } },
      'writer',
      'Revised packet',
    );
    await expect(call(action, input)).rejects.toThrow('fresh review');
    expect(board.list('approval')).toHaveLength(1);
  },
);

const startReviewer = async () => {
  const workspace = await fixture();
  const { service, card, request } = workspace;
  const turns = heldTurns();
  const thread = service.createConversation({
    title: 'Application review',
    participants: ['reviewer', 'submitter'],
    cardId: card.id,
  });
  const sent = await request(`/conversations/${thread.id}/messages`, 'POST', {
    content: '@reviewer Check the packet.',
  });
  expect(sent.response.status).toBe(202);
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  const token = turns[0].token;
  const handoff = {
    roleId: 'submitter',
    conversationId: thread.id,
    content: 'Check the form answers. No browser action requested.',
  };
  return { ...workspace, thread, turns, token, handoff };
};

it('requires a current approved export for role-initiated Submitter work and respects a user pause', async () => {
  const { service, board, approval, card, request, turns, token, handoff } = await startReviewer();
  for (const action of ['message', 'invoke']) {
    await expect(service.agentCall(token, action, handoff)).rejects.toThrow(
      'Approve the current packet for export',
    );
  }
  await expect(
    service.agentCall(token, 'delegate_round', { input: { delegates: [handoff] } }),
  ).rejects.toThrow('Approve the current packet for export');
  expect(board.list('task')).toEqual([]);

  board.decideApproval(approval.id, true);
  const queuePath = `/queue/${encodeURIComponent(`job:${card.id}`)}`;
  expect((await request(queuePath, 'PUT', { action: 'pause' })).response.ok).toBe(true);
  await expect(service.agentCall(token, 'message', handoff)).rejects.toThrow(
    'Resume the job queue',
  );
  expect(board.list('task')).toEqual([]);
  expect((await request(queuePath, 'PUT', { action: 'resume' })).response.ok).toBe(true);
  const { task } = (await service.agentCall(token, 'message', {
    ...handoff,
    content: 'Prepare the approved application.',
  })) as { task: AgentTask };
  expect(task).toMatchObject({ status: 'queued', runId: null });
  turns[0].complete();
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  expect(turns[1].context.role.id).toBe('submitter');
  turns[1].complete();
});

it('cancels queued Submitter work when the approved packet is no longer current at dispatch', async () => {
  const { service, board, card, approval, turns, token, handoff } = await startReviewer();
  board.decideApproval(approval.id, true);
  const { task } = (await service.agentCall(token, 'message', handoff)) as { task: AgentTask };
  board.updateCard(card.id, { packet: { ...packet, note: 'Changed packet' } }, 'user', 'Edit');
  turns[0].complete();
  await vi.waitFor(() =>
    expect(board.get<AgentTask>('task', task.id)).toMatchObject({
      status: 'cancelled',
      runId: null,
      error: expect.stringContaining('Approve the current packet for export'),
    }),
  );
  expect(board.list<Run>('run').map((run) => run.roleId)).toEqual(['reviewer']);
});

it('keeps mentions of Submitter in agent replies informational even after approval', async () => {
  const { service, board, card, approval, request } = await fixture();
  board.decideApproval(approval.id, true);
  vi.spyOn(adapters.demo, 'chat').mockResolvedValue({
    reply: 'I checked the form answers with @submitter in mind. No browser action requested.',
  });
  const thread = service.createConversation({
    title: 'Application review',
    participants: ['reviewer', 'submitter'],
    cardId: card.id,
  });
  const sent = await request(`/conversations/${thread.id}/messages`, 'POST', {
    content: '@reviewer Check the packet.',
  });
  expect(sent.response.status).toBe(202);
  await waitForSnapshot(request, (snapshot) =>
    snapshot.runs.some((run) => run.roleId === 'reviewer' && run.status === 'completed'),
  );
  expect(board.list('task')).toEqual([]);
});

it('exposes the same current approval to read_job and the attached Submitter, with a separate final decision', async () => {
  const { service, board, card, approval, readJob } = await fixture();
  expect(await readJob()).toHaveProperty('currentExportApproval', {
    id: approval.id,
    status: 'pending',
  });
  const approved = board.decideApproval(approval.id, true);
  const summary = {
    id: approved.id,
    packetDigest: approved.digest,
    contextRevision: approved.contextRevision,
    approvedAt: approved.decidedAt,
  };
  expect(await readJob()).toHaveProperty('currentExportApproval', {
    ...summary,
    status: 'approved',
  });
  board.rebuild();

  const run: Run = {
    id: randomUUID(),
    cardId: card.id,
    roleId: 'submitter',
    runtime: 'demo',
    mode: 'chat',
    status: 'running',
    message: '',
    startedAt: approved.decidedAt!,
    finishedAt: null,
  };
  board.record('run', run, 'submitter', 'Fictional supervised Submitter');
  const token = randomUUID();
  service.capabilities.set(token, { runId: run.id, roleId: run.roleId, cardId: card.id });
  const call = (action: string, data = {}) => service.agentCall(token, action, data);
  try {
    const before = await call('card', {});
    expect(before).toMatchObject({
      card: { currentExportApproval: { ...summary, status: 'approved' } },
      omittedFields: expect.arrayContaining(['description']),
    });
    for (const question of [
      'Can you paste the approval ID?',
      'Please paste the **export approval ID**.',
      ...legacyExportWaits.map(([, question]) => question),
    ]) {
      await expect(call('ask_user', { question })).rejects.toThrow(
        'Read currentExportApproval with pitchcrew_get_card',
      );
    }
    expect(board.list('user_input')).toEqual([]);
    await call('export', { approvalId: approved.id });
    expect(await readJob()).toHaveProperty('currentExportApproval', {
      ...summary,
      status: 'exported',
    });
    const field = await call('card', { input: { field: 'currentExportApproval' } });
    expect(field).toEqual({
      field: 'currentExportApproval',
      value: { ...summary, status: 'exported' },
    });

    const action = {
      kind: 'click',
      selector: 'button',
      purpose: 'submission',
      exportApprovalId: summary.id,
    };
    const requested = await call('computer_request', {
      input: action,
      reason: 'Submit fixture application',
    });
    expect(requested).toMatchObject({ approval: { status: 'pending', action } });
    const browserApproval = requested.approval as ComputerApproval;
    expect(browserApproval.id).not.toBe(summary.id);
    await expect(call('computer_execute', { approvalId: summary.id })).rejects.toThrow('not found');
    expect(
      await service.computer.execute(
        run.id,
        browserApproval.id,
        new AbortController().signal,
        () => {},
        0,
      ),
    ).toMatchObject({ status: 'pending' });
    expect(board.list('submission_attempt')).toEqual([]);
  } finally {
    service.capabilities.delete(token);
  }
});

const waitingSubmitter = async (questionText = 'Are you willing to relocate for this job?') => {
  const workspace = await fixture();
  const { service, card, request } = workspace;
  const turns = heldTurns();
  const thread = service.createConversation({
    title: 'Fixture application',
    participants: ['submitter'],
    cardId: card.id,
  });
  const { request: original } = (await service.externalCall('send_message', {
    conversationId: thread.id,
    content: 'Prepare the application from the reviewed packet.',
  })) as { request: ChatRequest };
  await vi.waitFor(() => expect(turns).toHaveLength(1));
  const result = await service.agentCall(turns[0].token, 'ask_user', { question: questionText });
  const question = result.question as UserInputRequest;
  const waiting = await waitForSnapshot(request, (s) => s.runs[0].status === 'waiting');
  expect(waiting.chatRequests?.[0].deliveries[0].status).toBe('waiting');
  return { ...workspace, turns, thread, original, question };
};

const legacyQuestion = (
  board: Board,
  q: UserInputRequest,
  question = 'Please paste the export approval ID.',
) =>
  board.record(
    'user_input',
    {
      ...q,
      question,
      continuationNotes: 'I inspected the application form and identified the resume field.',
    },
    'submitter',
    'Legacy question fixture',
  );

it('unblocks a same-thread MCP follow-up without treating its text as an approval', async () => {
  const { service, board, approval, question, thread, turns, card } = await waitingSubmitter();
  legacyQuestion(board, question);
  const { request } = (await service.externalCall('send_message', {
    conversationId: thread.id,
    content: 'Check the job record for the export approval.',
  })) as { request: ChatRequest };
  await vi.waitFor(() => expect(turns).toHaveLength(2));
  expect(board.get<UserInputRequest>('user_input', question.id)).toMatchObject({
    status: 'cancelled',
    cancellationReason: expect.stringContaining('later message'),
  });
  expect(board.get<ChatRequest>('chat_request', request.id).deliveries[0].runId).toBeTruthy();
  expect(
    await service.agentCall(turns[1].token, 'card', { input: { field: 'currentExportApproval' } }),
  ).toHaveProperty('value', null);
  expect(board.get('approval', approval.id)).toMatchObject({ status: 'pending' });
  expect(board.get('card', card.id)).toMatchObject({ state: 'awaiting_approval' });
  turns[1].complete();
});

it.each([
  'Are you willing to relocate for this job?',
  "I couldn't find the export approval ID — want to re-review the packet?",
  'Can you share feedback on the packet that has an export approval ID?',
  'I need the export approval ID, but can you re-review the packet?',
  'Before exporting, please share feedback on the export approval ID.',
])('keeps the ordinary question pending: %s', async (questionText) => {
  const { service, board, approval, question, thread, turns } =
    await waitingSubmitter(questionText);
  board.decideApproval(approval.id, true);
  const { request } = (await service.externalCall('send_message', {
    conversationId: thread.id,
    content: 'Check the job record for the export approval.',
  })) as { request: ChatRequest };
  await service.tickRoutines();
  expect(board.get<UserInputRequest>('user_input', question.id).status).toBe('pending');
  expect(board.get<ChatRequest>('chat_request', request.id).deliveries[0]).toMatchObject({
    status: 'queued',
    runId: null,
  });
  expect(turns).toHaveLength(1);
});

it.each(legacyExportWaits)(
  'recovers a legacy export wait at restart with %s',
  async (scenario, legacyQuestionText) => {
    const { daemon, directory, port, approval, question, thread, original, turns, service } =
      await waitingSubmitter();
    if (scenario === 'exported') {
      service.board.decideApproval(approval.id, true);
      await service.exportPacket(approval.id);
    }
    await daemon.close();
    const board = new Board(join(directory, 'pitchcrew.db'));
    try {
      legacyQuestion(board, question, legacyQuestionText);
      if (scenario !== 'exported') board.decideApproval(approval.id, true);
      if (scenario === 'queued follow-up') {
        const id = randomUUID();
        const content = 'Read the approval from the saved job.';
        const createdAt = new Date().toISOString();
        board.record(
          'message',
          {
            id,
            threadId: thread.id,
            from: 'user',
            to: 'submitter',
            content,
            cardId: question.cardId,
            runId: null,
            createdAt,
          },
          'user',
          'Saved queued follow-up',
        );
        board.record(
          'chat_request',
          { ...original, id, messageId: id, createdAt, content, order: original.order + 1 },
          'user',
          'Saved queued follow-up',
        );
      }
    } finally {
      board.close();
    }
    const restored = await createDaemon({
      directory,
      port,
      dev: true,
      ui: false,
      seedSkills: false,
    });
    resources.find((resource) => resource.daemon === daemon)!.daemon = restored;
    const saved = restored.service.board;
    saved.rebuild();
    expect(saved.get<UserInputRequest>('user_input', question.id).status).toBe('cancelled');
    expect(saved.get<Run>('run', question.runId).status).toBe('cancelled');
    expect(saved.get<ChatRequest>('chat_request', original.id).deliveries[0].status).toBe(
      'cancelled',
    );
    expect(saved.list<ChatRequest>('chat_request')).toHaveLength(2);
    await restored.service.tickRoutines();
    await vi.waitFor(() => expect(turns).toHaveLength(2));
    expect(turns[1].context.request).toContain(
      scenario === 'queued follow-up' ? 'Read the approval from the saved job.' : original.content,
    );
    if (scenario !== 'queued follow-up') {
      expect(turns[1].context.request).toContain(
        'Saved progress: I inspected the application form',
      );
      expect(turns[1].context.request).toContain('Reuse the packet when it is already exported.');
      expect(turns[1].context.request).toContain('check saved submission attempts');
    }
    expect(
      await restored.service.agentCall(turns[1].token, 'card', {
        input: { field: 'currentExportApproval' },
      }),
    ).toMatchObject({
      value: { id: approval.id, status: scenario === 'exported' ? 'exported' : 'approved' },
    });
    expect(saved.get('approval', approval.id)).toMatchObject({
      status: scenario === 'exported' ? 'consumed' : 'approved',
    });
    expect(saved.list('submission_attempt')).toEqual([]);
    turns[1].complete();
  },
);

it('withholds an older export when a new request for the same packet is pending', async () => {
  const { board, card, approval, readJob, service } = await fixture();
  board.decideApproval(approval.id, true);
  await service.exportPacket(approval.id);
  board.move(card.id, 'agreed', 'user');
  const replacement = board.requestApproval(card.id);
  expect(await readJob()).toHaveProperty('currentExportApproval', {
    id: replacement.id,
    status: 'pending',
  });
  board.decideApproval(replacement.id, true);
  expect(await readJob()).toHaveProperty('currentExportApproval.id', replacement.id);
});

it.each(['approved', 'pending', 'exported', 'legacy mismatch'] as const)(
  'sends a stale %s packet back for review and never exposes its approval',
  async (status) => {
    const { board, card, reviewed, approval, readJob, service } = await fixture();
    const context = reviewed.applicationContext!;
    if (status !== 'pending') board.decideApproval(approval.id, true);
    if (status === 'exported') await service.exportPacket(approval.id);
    if (status === 'legacy mismatch') {
      board.updateCard(
        card.id,
        { packetContextRevision: 'stale', packetReview: undefined },
        'user',
        'Legacy mismatch',
      );
      const before = board.events();
      expect(await readJob()).toHaveProperty('currentExportApproval', null);
      expect(board.events()).toEqual(before);
    }

    const saved = saveApplicationContext(
      board,
      card.id,
      context.sourceRevision,
      context.revision,
      {
        brief: { ...context.brief, constraints: status === 'legacy mismatch' ? [] : ['On-site'] },
        requirements: context.requirements,
        flagged: context.flagged,
      },
      true,
    );
    expect(saved.state).toBe('changes_requested');
    expect(saved.packet).toEqual(packet);
    expect(saved.packetReview).toBeUndefined();
    expect(board.get<{ status: string }>('approval', approval.id).status).toBe(
      status === 'exported' ? 'consumed' : 'rejected',
    );
    board.rebuild();
    expect(await readJob()).toMatchObject({
      state: 'changes_requested',
      currentExportApproval: null,
    });
    expect(() =>
      board.consumeApproval(approval.id, card.id, digestPacket(card.id, packet)),
    ).toThrow();
  },
);
