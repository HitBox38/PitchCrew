import { afterEach, expect, it, vi } from 'vitest';
import { adapters } from '@pitchcrew/adapters';
import type {
  Card,
  ChatMessage,
  ChatRequest,
  Role,
  Run,
  Snapshot,
  WritingCorrection,
  RunContext,
} from '@pitchcrew/core';
import { digestPacket } from '@pitchcrew/board';
import { packetExportFileName } from '@pitchcrew/core/packet-files';
import { packet } from '../../board/test/fixtures/packet.ts';
import {
  cleanup,
  setup,
  confirmFixtureApplication,
  finish,
  waitForSnapshot,
} from './helpers/daemon.ts';
import * as documents from '../src/quality/documents.ts';
import { reviewSummary } from './helpers/review-summary.ts';
const prepared = async () => {
  const env = await setup();
  await env.request('/profile', 'PUT', { name: 'profile.md', content: 'Built React interfaces.' });
  const card = env.daemon.service.createCard({
    company: 'Fictional quality review',
    title: 'Engineer',
    description: 'RAW-SOURCE-DO-NOT-PASS',
  });
  env.daemon.service.moveCard(card.id, 'shortlisted');
  await confirmFixtureApplication(env.request, card.id);
  return { ...env, card };
};

afterEach(cleanup);
const clearDocuments = { reports: [], errors: [], warnings: [], repairable: [] };

it('queues the full rewrite brief once from a group delivery into an isolated draft', async () => {
  const { daemon, request, card } = await prepared();
  vi.spyOn(documents, 'inspectPacketDocuments').mockResolvedValue(clearDocuments);
  const writer = daemon.service.board.get<Role>('role', 'writer');
  const before = {
    ...packet,
    resume: packet.resume + '\n\nA long generic opening.',
    note: 'Old handoff.',
  };
  daemon.service.board.move(card.id, 'drafting', 'user');
  await daemon.service.applyResult(card.id, writer, { role: 'writer', packet: before }, [
    { name: 'profile.md', content: 'Built React interfaces.' },
  ]);
  const revision = (await request<Snapshot>('/snapshot')).result.quality!.writingGuide.revision;
  await request('/quality', 'POST', {
    action: 'preference',
    revision,
    text: 'Prefer concrete openings.',
    scope: 'resume',
  });
  let complete!: (result: { reply: string }) => void;
  const replies = new Promise<{ reply: string }>((resolve) => {
    complete = resolve;
  });
  const chat = vi.spyOn(adapters.demo, 'chat').mockImplementation(() => replies);
  const launches: RunContext[] = [];
  vi.spyOn(adapters.demo, 'run').mockImplementation(async (context) => {
    launches.push(context);
    return { role: 'writer', packet };
  });
  const group = daemon.service.createConversation({
    title: 'Application revisions',
    participants: ['writer', 'reviewer'],
    cardId: card.id,
  });
  daemon.service.addMessage(
    group.id,
    'reviewer',
    'writer',
    'RAW-CHAT-DATA-SHOULD-NOT-BE-DRAFT-CONTEXT',
    card.id,
    null,
  );
  const quote = [
    'lead with the supported React work and explain why it is relevant.',
    'Tie each section to the confirmed role requirements and preserve verified facts.\n'
      .repeat(25)
      .trimEnd(),
  ].join('\n');
  const brief = [
    'Rewrite the whole packet from scratch using the verified profile.',
    `In the opening, ${quote}`,
    'Write a new handoff note for the replacement packet.',
  ].join('\n\n');
  const preference = 'Prefer role-specific evidence and concrete openings. '.repeat(25).trim();
  const delivery = (
    await request<ChatRequest>(`/conversations/${group.id}/messages`, 'POST', {
      content: brief,
    })
  ).result;
  await vi.waitFor(() => expect(chat).toHaveBeenCalledTimes(2));
  const correction = {
    input: {
      action: 'writing_correct',
      messageId: delivery.messageId,
      quote,
      preference,
      scope: 'resume',
      writerId: 'writer',
    },
  };
  const tokens = Array.from(daemon.service.capabilities.keys());
  try {
    daemon.service.board.updateCard(
      card.id,
      { owner: writer.id },
      writer.id,
      'Writer claimed the application',
    );
    await expect(daemon.service.agentCall(tokens[0]!, 'quality', correction)).rejects.toThrow(
      `Wait for ${writer.name} to finish working on this application`,
    );
    daemon.service.board.updateCard(
      card.id,
      { owner: null },
      writer.id,
      'Writer released the application',
    );
    const blocker: Run = {
      id: 'concurrent-review',
      cardId: card.id,
      roleId: 'reviewer',
      runtime: 'demo',
      status: 'running',
      mode: 'workflow',
      requestId: delivery.id,
      message: 'Reviewing fixture packet',
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    daemon.service.board.record('run', blocker, 'reviewer', 'Started fixture review');
    await expect(daemon.service.agentCall(tokens[0]!, 'quality', correction)).rejects.toThrow(
      'to finish working on this application',
    );
    expect(daemon.service.board.list('writing_correction')).toHaveLength(0);
    expect(daemon.service.board.list('task')).toHaveLength(0);
    daemon.service.board.record(
      'run',
      { ...blocker, status: 'completed', finishedAt: new Date().toISOString() },
      'reviewer',
      'Finished fixture review',
    );
    const queued = await daemon.service.agentCall(tokens[0]!, 'quality', correction);
    expect(queued.taskId).toBeDefined();
    daemon.service.board.updateCard(
      card.id,
      { owner: writer.id },
      writer.id,
      'Writer claimed the correction',
    );
    expect(await daemon.service.agentCall(tokens[1]!, 'quality', correction)).toMatchObject({
      correctionId: queued.correctionId,
      alreadyQueued: true,
    });
  } finally {
    daemon.service.board.updateCard(card.id, { owner: null }, writer.id, 'Released fixture claim');
    complete({ reply: 'Queued the requested correction.' });
  }
  const finished = await waitForSnapshot(
    request,
    (s) => s.tasks.length === 1 && s.tasks[0].status === 'completed',
  );
  expect(finished.tasks[0].content).toBe(brief);
  expect(finished.cards.find((job) => job.id === card.id)?.packet).toEqual(packet);
  expect(launches).toHaveLength(1);
  expect(launches[0].purpose).toBe('application-draft');
  expect(launches[0].request).toBe(brief);
  expect(launches[0].writingGuide?.preferences[0].text).toBe('Prefer concrete openings.');
  expect(JSON.stringify(launches[0])).not.toContain('RAW-SOURCE-DO-NOT-PASS');
  expect(JSON.stringify(launches[0])).not.toContain('RAW-CHAT-DATA-SHOULD-NOT-BE-DRAFT-CONTEXT');
  const evidence = daemon.service.board.list<WritingCorrection>('writing_correction')[0];
  expect(evidence).toMatchObject({ instruction: quote, preference, eligible: false });
  expect(evidence.before.resume).toBe(before.resume);
  expect(evidence.after?.resume).toBe(packet.resume);
  const snapshot = (await request<Snapshot>('/snapshot')).result;
  expect(snapshot.quality?.writingCorrections[0]).not.toHaveProperty('before');
});

it.each(['retry', 'skip', 'external relay', 'external answer'])(
  'handles a second queued correction after the first saves (%s)',
  async (choice) => {
    const { daemon, request, card } = await prepared();
    const { board, runtimeMaintenance } = daemon.service;
    vi.spyOn(documents, 'inspectPacketDocuments').mockResolvedValue(clearDocuments);
    board.move(card.id, 'drafting', 'user');
    await daemon.service.applyResult(
      card.id,
      board.get<Role>('role', 'writer'),
      { role: 'writer', packet },
      [{ name: 'profile.md', content: 'Built React interfaces.' }],
    );
    const originalPacket = board.get<Card>('card', card.id).packet!;
    const firstPacket = { ...packet, resume: `${packet.resume}\n\nBuilt React interfaces.` };
    const secondPacket = { ...firstPacket, note: 'Updated handoff.' };
    const launch = vi
      .spyOn(adapters.demo, 'run')
      .mockResolvedValueOnce({ role: 'writer', packet: firstPacket })
      .mockResolvedValueOnce({ role: 'writer', packet: secondPacket });
    const hold = vi
      .spyOn(runtimeMaintenance, 'held')
      .mockImplementation((config) => 'id' in config && config.id === 'writer');
    const thread = daemon.service.createConversation({
      title: 'Application corrections',
      participants: ['scout'],
      cardId: card.id,
    });
    const corrections: { taskId: string; correctionId: string }[] = [];
    const askForCorrection = 'Ask which part of the packet to revise.';
    vi.spyOn(adapters.demo, 'chat').mockImplementation(async (context) => {
      if (context.request === askForCorrection) {
        await daemon.service.agentCall(context.mcp.env.PITCHCREW_RUN_TOKEN, 'ask_user', {
          question: 'Which part should I revise?',
        });
        return { reply: '' };
      }
      const delivery = board
        .list<ChatRequest>('chat_request')
        .find((r) => r.content === context.request)!;
      const message = board.get<ChatMessage>('message', delivery.messageId);
      const result = await daemon.service.agentCall(
        context.mcp.env.PITCHCREW_RUN_TOKEN,
        'quality',
        {
          input: {
            action: 'writing_correct',
            messageId: delivery.messageId,
            quote: message.content,
            preference: message.content,
            scope: 'all',
            writerId: 'writer',
          },
        },
      );
      corrections.push({
        taskId: String(result.taskId),
        correctionId: String(result.correctionId),
      });
      return { reply: 'Queued the requested correction.' };
    });
    const requests = ['Mention the React interfaces.', 'Update the handoff note.'];
    const send = (content: string) =>
      request(`/conversations/${thread.id}/messages`, 'POST', { content });
    await send(requests[0]);
    if (choice === 'external relay')
      await daemon.service.externalCall('send_message', {
        conversationId: thread.id,
        content: requests[1],
      });
    else if (choice === 'external answer') {
      await send(askForCorrection);
      const waiting = await waitForSnapshot(request, (s) =>
        s.runs.some((r) => r.status === 'waiting'),
      );
      const question = waiting.userInputs!.find((q) => q.status === 'pending')!;
      await daemon.service.externalCall('answer_question', {
        conversationId: thread.id,
        questionId: question.id,
        text: requests[1],
      });
    } else await send(requests[1]);
    const queued = await waitForSnapshot(
      request,
      (s) => s.tasks.filter((t) => t.status === 'queued').length === 2,
    );
    const [first, second] = corrections;
    expect(
      board.get<WritingCorrection>('writing_correction', second.correctionId).packetDigest,
    ).toBe(digestPacket(card.id, originalPacket));
    expect(launch).not.toHaveBeenCalled();

    hold.mockRestore();
    const queueId = queued.queue!.queues.find((q) => q.cardId === card.id)!.id;
    const queuePath = `/queue/${encodeURIComponent(queueId)}`;
    expect((await request(queuePath, 'PUT', { action: 'resume' })).response.status).toBe(200);
    const settled = await waitForSnapshot(request, (s) =>
      s.tasks.some((t) => t.id === second.taskId && t.status !== 'queued'),
    );
    expect(settled.tasks.find((t) => t.id === first.taskId)?.status).toBe('completed');
    expect(settled.cards.find((c) => c.id === card.id)?.packet).toMatchObject(firstPacket);
    const savedFirstPacket = board.get<Card>('card', card.id).packet!;
    expect(launch).toHaveBeenCalledTimes(1);

    if (choice === 'external relay' || choice === 'external answer') {
      expect(settled.tasks.find((t) => t.id === second.taskId)).toMatchObject({
        status: 'cancelled',
        runId: null,
      });
      expect(settled.queue?.queues.some((q) => q.id === queueId && q.paused)).toBe(false);
      return;
    }
    expect(settled.tasks.find((t) => t.id === second.taskId)).toMatchObject({
      status: 'failed',
      runId: null,
      error: expect.stringContaining('Retry follow-up'),
    });
    expect(settled.queue!.queues.find((q) => q.id === queueId)).toMatchObject({
      paused: true,
      pauseKind: 'failed',
    });

    if (choice === 'skip') {
      launch.mockReset().mockResolvedValue({
        role: 'reviewer',
        passed: true,
        feedback: [],
        summary: reviewSummary(),
      });
      const review = await request<ChatRequest>('/queue/actions', 'POST', {
        cardId: card.id,
        action: 'review',
      });
      expect(review.response.status).toBe(202);
      const skip = await request(queuePath, 'PUT', {
        action: 'skip-follow-up',
        taskId: second.taskId,
      });
      expect(skip.response.status).toBe(200);
      const reviewed = await waitForSnapshot(request, (s) =>
        s.runs.some((r) => r.requestId === review.result.id && r.status === 'completed'),
      );
      expect(reviewed.tasks.find((t) => t.id === second.taskId)?.status).toBe('cancelled');
      expect(reviewed.cards.find((c) => c.id === card.id)?.packet).toMatchObject(firstPacket);
      expect(launch.mock.calls.map(([context]) => context.purpose)).toEqual(['application-review']);
      return;
    }

    const retry = await request(queuePath, 'PUT', {
      action: 'retry-follow-up',
      taskId: second.taskId,
    });
    expect(retry.response.status).toBe(200);
    const finished = await waitForSnapshot(request, (s) =>
      s.tasks.some((t) => t.id === second.taskId && t.status === 'completed'),
    );
    expect(finished.cards.find((c) => c.id === card.id)?.packet).toMatchObject(secondPacket);
    expect(launch.mock.calls.map(([context]) => context.request)).toEqual(requests);
    expect(board.get<WritingCorrection>('writing_correction', second.correctionId)).toMatchObject({
      packetDigest: digestPacket(card.id, savedFirstPacket),
      before: { resume: firstPacket.resume },
      after: { resume: secondPacket.resume, coverLetter: secondPacket.coverLetter },
    });
  },
);

it('runs at most one document correction plus Reviewer recheck, with scoped tools usable in both stages', async () => {
  const { daemon, request, card } = await prepared();
  const draftingSkill = daemon.service.saveSkill({
    name: 'Tailoring guidance',
    content: 'Lead with matching outcomes.',
    scope: 'roles',
    roleIds: ['writer'],
    includeInEveryRun: false,
  });
  const layoutSkill = daemon.service.saveSkill({
    name: 'Layout guidance',
    content: 'Check section breaks.',
    scope: 'roles',
    roleIds: ['writer'],
    includeInEveryRun: false,
  });
  const record = vi.spyOn(daemon.service.diagnostics!, 'record');
  vi.spyOn(documents, 'inspectPacketDocuments').mockResolvedValue({
    ...clearDocuments,
    repairable: ['resume.pdf page 2: possible stranded heading'],
    warnings: ['Check the preview.'],
  });
  const guard = vi.spyOn(daemon.service.runtimeMaintenance, 'guard');
  const calls: string[] = [];
  vi.spyOn(adapters.demo, 'run').mockImplementation(async (context) => {
    calls.push(context.purpose!);
    if (calls.length === 1)
      await daemon.service.agentCall(context.mcp.env.PITCHCREW_RUN_TOKEN, 'read_skill', {
        input: { skillId: draftingSkill.id },
      });
    if (calls.length === 2)
      await daemon.service.agentCall(context.mcp.env.PITCHCREW_RUN_TOKEN, 'read_skill', {
        input: { skillId: layoutSkill.id },
      });
    expect(context.card).not.toHaveProperty('packetSkills');
    await expect(
      daemon.service.agentCall(context.mcp.env.PITCHCREW_RUN_TOKEN, 'card', {}),
    ).resolves.toHaveProperty('card');
    return context.purpose === 'application-review'
      ? { role: 'reviewer', passed: true, feedback: [], summary: reviewSummary() }
      : { role: 'writer', packet };
  });
  const run = (await request<Run>(`/cards/${card.id}/run`, 'POST', { roleId: 'writer' })).result;
  const snapshot = await finish(request, run.id);
  expect(calls).toEqual(['application-draft', 'application-draft', 'application-review']);
  expect(snapshot.cards.find((c) => c.id === card.id)?.packetSkills).toEqual(
    expect.arrayContaining([
      { id: draftingSkill.id, delivery: 'on_demand' },
      { id: layoutSkill.id, delivery: 'on_demand' },
    ]),
  );
  expect(guard.mock.calls.map(([role]) => role.runtime)).toEqual(['demo', 'demo', 'demo']);
  expect(guard.mock.calls.map(([role]) => (role as Role).id)).toEqual([
    'writer',
    'writer',
    'reviewer',
  ]);
  const current = snapshot.cards.find((c) => c.id === card.id)!;
  expect(current.state).toBe('agreed');
  expect(current.feedback).toContain('Warning: Check the preview.');
  expect(current.packetReview).toBeDefined();
  await vi.waitFor(() => expect(daemon.service.controllers.size).toBe(0));
  expect(record.mock.calls.filter(([event]) => event === '$ai_trace')).toHaveLength(3);
  expect(record.mock.calls.filter(([event]) => event === '$ai_span')).toHaveLength(3);
});

it('records both failed document-correction and parent traces with content-free linked errors', async () => {
  const { daemon, request, card } = await prepared();
  const record = vi.spyOn(daemon.service.diagnostics!, 'record');
  vi.spyOn(documents, 'inspectPacketDocuments').mockResolvedValue({
    ...clearDocuments,
    repairable: ['Possible stranded heading'],
  });
  const error = new SyntaxError('Private correction /Users/fictional/resume.md');
  vi.spyOn(adapters.demo, 'run')
    .mockResolvedValueOnce({ role: 'writer', packet })
    .mockRejectedValueOnce(error);
  const run = (await request<Run>(`/cards/${card.id}/run`, 'POST', { roleId: 'writer' })).result;
  await vi.waitFor(() => expect(daemon.service.controllers.size).toBe(0));
  expect(daemon.service.board.get<Run>('run', run.id)).toMatchObject({
    status: 'failed',
    message: error.message,
  });
  const traces = record.mock.calls.filter(([event]) => event === '$ai_trace');
  expect(traces).toHaveLength(2);
  for (const [, properties] of traces)
    expect(properties).toMatchObject({ outcome: 'failed', failure_category: 'validation' });
  const failedSpan = record.mock.calls.find(
    ([event, properties]) => event === '$ai_span' && properties.outcome === 'failed',
  )!;
  expect(
    traces.some(([, properties]) => properties.$ai_trace_id === failedSpan[1].$ai_trace_id),
  ).toBe(true);
  expect(JSON.stringify(record.mock.calls)).not.toContain('Private');
});

it('keeps quality mutations behind the local session and rejects stale guide writes', async () => {
  const { daemon, request } = await setup();
  const denied = await fetch(`${daemon.url}/api/quality`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'learning', revision: 1, automatic: false }),
  });
  expect(denied.status).toBe(403);
  const state = (await request<Snapshot>('/snapshot')).result.quality!;
  expect(
    (
      await request('/quality', 'POST', {
        action: 'learning',
        revision: state.writingGuide.revision,
        automatic: false,
      })
    ).response.status,
  ).toBe(200);
  expect(
    (
      await request('/quality', 'POST', {
        action: 'learning',
        revision: state.writingGuide.revision,
        automatic: true,
      })
    ).response.status,
  ).toBe(400);
});

it('offers verified DOCX files for approval and export when PDF rendering fails', async () => {
  const { daemon, request, card } = await prepared();
  const board = daemon.service.board;
  board.move(card.id, 'drafting', 'user');
  await daemon.service.applyResult(
    card.id,
    board.get<Role>('role', 'writer'),
    { role: 'writer', packet: { ...packet, resume: packet.resume + '\n\nمرحبا' } },
    [{ name: 'profile.md', content: 'Built React interfaces.' }],
  );
  await daemon.service.applyResult(
    card.id,
    board.get<Role>('role', 'reviewer'),
    { role: 'reviewer', passed: true, feedback: [], summary: reviewSummary() },
    [{ name: 'profile.md', content: 'Built React interfaces.' }],
  );
  const { response, result: approval } = await request<import('@pitchcrew/core').Approval>(
    `/cards/${card.id}/approval`,
    'POST',
    { formats: ['pdf', 'docx'] },
  );
  expect(response.status).toBe(201);
  expect(approval.artifacts?.map((a) => a.name)).toEqual([
    'cover_letter.pdf',
    'resume.docx',
    'cover_letter.docx',
  ]);
  expect(approval.documentVerification).toContainEqual(
    expect.objectContaining({ name: 'resume.pdf', status: 'blocked' }),
  );
  expect(approval.documentVerification).toContainEqual(
    expect.objectContaining({ name: 'resume.docx', status: 'verified' }),
  );
  await request(`/approvals/${approval.id}/decide`, 'POST', { approved: true });
  const exported = await request<{ directory: string }>(`/approvals/${approval.id}/export`, 'POST');
  expect(exported.response.status).toBe(200);
  const { readFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  for (const artifact of approval.artifacts!)
    expect(
      (
        await readFile(
          join(
            exported.result.directory,
            packetExportFileName(approval.packet.resume, artifact.name),
          ),
        )
      ).toString('base64'),
    ).toBe(artifact.bytes);
  expect(board.get<import('@pitchcrew/core').Approval>('approval', approval.id).status).toBe(
    'consumed',
  );
});

it('does not start a document repair stage after the user pauses its job queue', async () => {
  const { daemon, request, card } = await prepared();
  vi.spyOn(documents, 'inspectPacketDocuments').mockResolvedValue({
    ...clearDocuments,
    repairable: ['Possible stranded heading'],
  });
  const launch = vi.spyOn(adapters.demo, 'run').mockImplementation(async () => {
    const queue = daemon.service.board
      .list<import('@pitchcrew/core').WorkQueue>('work_queue')
      .find((q) => q.cardId === card.id)!;
    daemon.service.board.record(
      'work_queue',
      { ...queue, paused: true, pauseKind: 'user', reason: 'Paused by you.' },
      'user',
      'Pause this job',
    );
    return { role: 'writer', packet };
  });
  const run = (await request<Run>(`/cards/${card.id}/run`, 'POST', { roleId: 'writer' })).result;
  const snapshot = await waitForSnapshot(request, (s) =>
    s.runs.some((r) => r.id === run.id && r.status !== 'running'),
  );
  expect(launch).toHaveBeenCalledTimes(1);
  expect(snapshot.runs.find((r) => r.id === run.id)).toMatchObject({
    status: 'failed',
    message: 'Paused by you.',
  });
  expect(snapshot.cards.find((c) => c.id === card.id)?.packetReview).toBeUndefined();
  expect(
    daemon.service.board
      .list<import('@pitchcrew/core').WorkQueue>('work_queue')
      .find((q) => q.cardId === card.id)?.paused,
  ).toBe(true);
});
