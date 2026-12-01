import * as packet from '@pitchcrew/packet';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Approval, Card, ChatRequest, Role, Run, TelemetryBatch } from '@pitchcrew/core';
import { cleanup, confirmFixtureApplication, finish, setup } from './helpers/daemon.ts';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
afterEach(cleanup);
const publishedExport = [
  { event: 'packet_exported', properties: { observed_at_ms: expect.any(Number) } },
];
const prepare = async () => {
  const host = await setup(false, {
    analytics: { token: 'phc_fixture', host: 'https://analytics.example.invalid' },
  });
  await host.request('/profile', 'PUT', {
    name: 'profile.md',
    content: '# Example Candidate\n\n- Built React interfaces.\n',
  });
  const { result: card } = await host.request<Card>('/cards', 'POST', {
    company: 'Fictional Handoff',
    title: 'React Engineer',
    description: 'Build React interfaces.',
    url: 'https://example.com/application',
  });
  await confirmFixtureApplication(host.request, card.id);
  await host.request(`/cards/${card.id}/move`, 'POST', { state: 'shortlisted' });
  for (const roleId of ['writer', 'reviewer']) {
    const { result: run } = await host.request<Run>(`/cards/${card.id}/run`, 'POST', { roleId });
    await finish(host.request, run.id);
  }
  const { result: approval } = await host.request<Approval>(
    `/cards/${card.id}/approval`,
    'POST',
    {},
  );
  const { result: baseline } = await host.request<TelemetryBatch>('/telemetry/funnel');
  const usages = async () => {
    const { result } = await host.request<TelemetryBatch>(
      `/telemetry/funnel?after=${baseline.cursor}`,
    );
    return result.observations.map(({ event, properties }) => ({ event, properties }));
  };
  return { ...host, card, approval, usages };
};
describe('user-only post-approval submission handoff', { timeout: 60000 }, () => {
  it('requires approval, exports once, and leaves a manual application unsubmitted', async () => {
    const { request, daemon, approval, card, usages } = await prepare();
    expect(
      (await request(`/approvals/${approval.id}/submit`, 'POST', { method: 'manual' })).response
        .status,
    ).toBe(400);
    await request(`/approvals/${approval.id}/decide`, 'POST', { approved: true });
    const { result, response } = await request<Approval>(
      `/approvals/${approval.id}/submit`,
      'POST',
      { method: 'manual' },
    );
    expect(response.status).toBe(200);
    expect(result).toMatchObject({ status: 'consumed', submission: { method: 'manual' } });
    expect(
      await readFile(join(result.exportDirectory!, 'Example_Candidate_CV.md'), 'utf8'),
    ).toContain('Built React interfaces.');
    const repeat = await request<Approval>(`/approvals/${approval.id}/submit`, 'POST', {
      method: 'manual',
    });
    expect(repeat.result.exportDirectory).toBe(result.exportDirectory);
    expect(await usages()).toEqual(publishedExport);
    expect(daemon.service.board.get<Card>('card', card.id).state).toBe('awaiting_approval');
    expect(daemon.service.board.list<ChatRequest>('chat_request')).toHaveLength(0);
    daemon.service.board.rebuild();
    expect(daemon.service.board.get<Approval>('approval', approval.id).submission?.method).toBe(
      'manual',
    );
    await writeFile(join(result.exportDirectory!, 'Example_Candidate_CV.md'), 'Changed on disk');
    const changed = await request(`/approvals/${approval.id}/submit`, 'POST', { method: 'manual' });
    expect(changed.response.status).toBe(400);
    expect(daemon.service.board.list<ChatRequest>('chat_request')).toHaveLength(0);
  });
  it('recovers an interrupted export without consuming a second approval', async () => {
    const { request, daemon, approval, card, usages } = await prepare();
    const { service } = daemon;
    await request(`/approvals/${approval.id}/decide`, 'POST', { approved: true });
    const write = vi
      .spyOn(packet, 'writePacket')
      .mockRejectedValueOnce(new Error('Fictional disk interruption'));
    expect(
      (await request(`/approvals/${approval.id}/submit`, 'POST', { method: 'manual' })).response
        .status,
    ).toBe(400);
    expect(daemon.service.board.get<Approval>('approval', approval.id)).toMatchObject({
      status: 'consumed',
    });
    expect(await usages()).toEqual([]);
    write.mockRestore();
    const grantChat = (roleId: string) => {
      const id = `interrupted-export-${roleId}`;
      const run: Run = {
        id,
        cardId: card.id,
        roleId,
        runtime: 'demo',
        mode: 'chat',
        status: 'running',
        message: '',
        startedAt: new Date().toISOString(),
        finishedAt: null,
      };
      service.board.record('run', run, roleId, 'Fictional job chat');
      service.capabilities.set(id, { runId: id, roleId, cardId: card.id });
      return (action: string, input: Record<string, unknown>) =>
        service.agentCall(id, action, { input });
    };
    const reviewer = grantChat('reviewer');
    const submitter = grantChat('submitter');
    const incomplete = { id: approval.id, status: 'export_incomplete' };
    const readJob = async () => (await service.externalCall('read_job', { cardId: card.id })).card;
    expect(await readJob()).toHaveProperty('currentExportApproval', incomplete);
    for (const input of [{}, { formats: ['pdf'] }]) {
      expect(await reviewer('request_export_approval', input)).toEqual({ approval: incomplete });
    }
    expect(await submitter('card', { field: 'currentExportApproval' })).toHaveProperty(
      'value',
      null,
    );
    expect(service.board.list('approval')).toHaveLength(1);

    const resumed = await request<Approval>(`/approvals/${approval.id}/submit`, 'POST', {
      method: 'manual',
    });
    expect(resumed.response.status).toBe(200);
    expect(resumed.result.exportDirectory).toContain('try-export-');
    expect(await readJob()).toHaveProperty('currentExportApproval.status', 'exported');
    const again = await request<Approval>(`/approvals/${approval.id}/submit`, 'POST', {
      method: 'manual',
    });
    expect(again.result.exportDirectory).toBe(resumed.result.exportDirectory);
    expect(await usages()).toEqual(publishedExport);
  });
  it('counts published files even when the agent handoff fails and later reuses them', async () => {
    const { request, daemon, approval, usages } = await prepare();
    await request(`/approvals/${approval.id}/decide`, 'POST', { approved: true });
    vi.spyOn(packet, 'matchingPacketExport').mockRejectedValueOnce(
      new Error('Fictional handoff failure'),
    );
    const path = `/approvals/${approval.id}/submit`;
    const failed = await request(path, 'POST', { method: 'agent', roleId: 'submitter' });
    expect(failed.response.status).toBe(400);
    const saved = daemon.service.board.get<Approval>('approval', approval.id);
    expect(saved.submission).toBeUndefined();
    expect(
      await readFile(join(saved.exportDirectory!, 'Example_Candidate_CV.md'), 'utf8'),
    ).toContain('Built React interfaces.');
    expect(await usages()).toEqual(publishedExport);

    expect((await request(path, 'POST', { method: 'manual' })).response.status).toBe(200);
    expect(await usages()).toEqual(publishedExport);
  });
  it('reuses published files without another event when saving the export record fails', async () => {
    const { request, daemon, approval, usages } = await prepare();
    await request(`/approvals/${approval.id}/decide`, 'POST', { approved: true });
    const board = daemon.service.board;
    const record = board.record;
    let publishedDirectory: string | undefined;
    const failExportRecord = vi.spyOn(board, 'record').mockImplementation((kind, data, ...args) => {
      if (kind === 'approval' && 'exportDirectory' in data && data.exportDirectory) {
        publishedDirectory = data.exportDirectory;
        throw new Error('Fictional approval persistence failure');
      }
      return record(kind, data, ...args);
    });

    const path = `/approvals/${approval.id}/submit`;
    const failed = await request<{ error: string }>(path, 'POST', { method: 'manual' });
    expect(failed.response.status).toBe(400);
    expect(failed.result.error).toBe('Fictional approval persistence failure');
    expect(board.get<Approval>('approval', approval.id).exportDirectory).toBeUndefined();
    expect(publishedDirectory).toBeDefined();
    expect(await readFile(join(publishedDirectory!, 'Example_Candidate_CV.md'), 'utf8')).toContain(
      'Built React interfaces.',
    );
    expect(await usages()).toEqual(publishedExport);

    failExportRecord.mockRestore();
    const recovered = await request<Approval>(path, 'POST', { method: 'manual' });
    expect(recovered.response.status).toBe(200);
    expect(recovered.result.exportDirectory).toBe(publishedDirectory);
    expect(await usages()).toEqual(publishedExport);
  });
  it('checks agent setup before exporting and deduplicates concurrent preparation requests', async () => {
    const { request, daemon, approval, card, usages } = await prepare();
    await request(`/approvals/${approval.id}/decide`, 'POST', { approved: true });
    const role = daemon.service.board.get<Role>('role', 'submitter');
    daemon.service.board.record(
      'role',
      { ...role, enabled: false },
      'user',
      'Pause fixture Submitter',
    );
    expect(
      (
        await request(`/approvals/${approval.id}/submit`, 'POST', {
          method: 'agent',
          roleId: 'submitter',
        })
      ).response.status,
    ).toBe(400);
    expect(daemon.service.board.get<Approval>('approval', approval.id).status).toBe('approved');
    daemon.service.board.record('role', role, 'user', 'Restore fixture Submitter');
    const responses = await Promise.all(
      Array.from({ length: 3 }, () =>
        request<Approval>(`/approvals/${approval.id}/submit`, 'POST', {
          method: 'agent',
          roleId: 'submitter',
        }),
      ),
    );
    expect(responses.map((item) => item.response.status)).toEqual([200, 200, 200]);
    expect(await usages()).toEqual(publishedExport);
    const ids = responses.map((item) => item.result.submission?.requestId);
    expect(new Set(ids).size).toBe(1);
    const saved = daemon.service.board
      .list<ChatRequest>('chat_request')
      .filter((item) => item.submissionApprovalId === approval.id);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      threadId: responses[0]!.result.submission?.threadId,
      deliveries: [expect.objectContaining({ roleId: 'submitter' })],
      content: expect.stringContaining(
        'Submit this application under my browser permissions. Mark the final click or Enter with purpose submission and this export approval ID.',
      ),
    });
    expect(daemon.service.board.get<Card>('card', card.id).state).toBe('awaiting_approval');
    expect(daemon.service.board.list('submission_attempt')).toHaveLength(0);
  });
  it('rejects stale packets and cannot use the handoff to approve itself', async () => {
    const { request, daemon, approval, card } = await prepare();
    await request(`/approvals/${approval.id}/decide`, 'POST', { approved: true });
    const current = daemon.service.board.get<Card>('card', card.id);
    daemon.service.board.record(
      'card',
      { ...current, packet: { ...current.packet!, resume: 'Changed after approval' } },
      'user',
      'Change fixture packet',
    );
    expect(
      (await request(`/approvals/${approval.id}/submit`, 'POST', { method: 'manual' })).response
        .status,
    ).toBe(400);
    expect(daemon.service.board.get<Approval>('approval', approval.id).status).toBe('approved');
    expect(
      (
        await fetch(`${daemon.url}/api/approvals/${approval.id}/submit`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ method: 'manual' }),
        })
      ).status,
    ).toBe(403);
  });
});
