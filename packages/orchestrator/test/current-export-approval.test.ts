import { digestPacket, saveApplicationContext } from '@pitchcrew/board';
import { cardInput, type ComputerApproval, type Run } from '@pitchcrew/core';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { reviewFixturePacket } from '../../board/test/fixtures/application-context.ts';
import { packet } from '../../board/test/fixtures/packet.ts';
import { cleanup, setup } from './helpers/daemon.ts';

afterEach(cleanup);

const fixture = async () => {
  const { daemon } = await setup(false, {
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
  const { service } = daemon;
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
  const approval = board.requestApproval(card.id);
  const readJob = async () => (await service.externalCall('read_job', { cardId: card.id })).card;
  return { service, board, card, reviewed, approval, readJob };
};

it('exposes the same current approval to read_job and the attached Submitter, with a separate final decision', async () => {
  const { service, board, card, approval, readJob } = await fixture();
  expect(await readJob()).toHaveProperty('currentExportApproval', null);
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

it('withholds an older export when a new request for the same packet is pending', async () => {
  const { board, card, approval, readJob, service } = await fixture();
  board.decideApproval(approval.id, true);
  await service.exportPacket(approval.id);
  board.move(card.id, 'agreed', 'user');
  const replacement = board.requestApproval(card.id);
  expect(await readJob()).toHaveProperty('currentExportApproval', null);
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
