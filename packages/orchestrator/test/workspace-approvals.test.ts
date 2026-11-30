import type { Approval, ComputerApproval, Snapshot } from '@pitchcrew/core';
import { applyWorkspaceDelta, workspaceDeltaHeader } from '@pitchcrew/core/workspace-delta';
import { renderArtifacts } from '@pitchcrew/packet';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { packet } from '../../board/test/fixtures/packet.ts';
import { cleanup, setup } from './helpers/daemon.ts';

afterEach(cleanup);

it('keeps active approval evidence exact and loads settled evidence through its session-only detail', async () => {
  const { daemon, request } = await setup();
  const board = daemon.service.board;
  const artifacts = await renderArtifacts(packet, ['pdf', 'docx'], 'plain', {
    sources: ['resume'],
  });
  const createdAt = new Date().toISOString();
  const pending: Approval = {
    id: randomUUID(),
    cardId: randomUUID(),
    action: 'export_packet',
    digest: 'fixture-digest',
    packet,
    artifacts,
    status: 'pending',
    createdAt,
    decidedAt: null,
  };
  const browser: ComputerApproval = {
    id: randomUUID(),
    cardId: pending.cardId,
    roleId: 'scout',
    runId: randomUUID(),
    reason: 'Inspect fictional opening',
    digest: 'fixture-action',
    action: { kind: 'click', selector: '#next' },
    page: {
      url: 'https://example.com/job',
      title: 'Fictional job',
      text: 'Full fixture capture',
      screenshot: 'Fictional screenshot bytes',
      digest: 'fixture-page',
      elements: [
        { ref: 'other', tag: 'span', name: 'Other text' },
        { ref: 'target', tag: 'button', name: 'Continue' },
      ],
    },
    uploadContent: '',
    uploadPreview: 'Fictional upload preview',
    status: 'pending',
    error: '',
    createdAt,
    decidedAt: null,
  };
  const workspace = async () => (await request<Snapshot>('/snapshot?view=workspace')).result;
  board.record('approval', pending, 'user', 'Fictional packet approval');
  board.record('computer_approval', browser, 'user', 'Fictional browser decision');
  const initial = await workspace();
  expect(initial.approvals).toEqual([pending]);
  expect(initial.computerApprovals).toEqual([browser]);
  const pages = initial.artifactPages;
  expect(pages?.[artifacts[0]!.digest]).toBe(1);
  const approved = { ...pending, status: 'approved' as const, decidedAt: createdAt };
  const granted = { ...browser, status: 'approved' as const, decidedAt: createdAt };
  board.record('approval', approved, 'user', 'Fictional approval');
  board.record('computer_approval', granted, 'user', 'Fictional approval');
  const active = await workspace();
  expect(active.approvals).toEqual([approved]);
  expect(active.computerApprovals).toEqual([granted]);
  const activeBase = await request<Snapshot>('/snapshot?view=workspace', 'GET', undefined, {
    [workspaceDeltaHeader]: '1',
  });
  const consumed = { ...approved, status: 'consumed' as const };
  const used = { ...granted, status: 'consumed' as const };
  board.record('approval', consumed, 'user', 'Fictional export');
  board.record('computer_approval', used, 'user', 'Fictional browser action');
  const compact = await workspace();
  const delta = await request<Parameters<typeof applyWorkspaceDelta>[1]>(
    '/snapshot?view=workspace',
    'GET',
    undefined,
    {
      [workspaceDeltaHeader]: '1',
      'if-none-match': activeBase.response.headers.get('etag')!,
    },
  );
  const current = await request<Snapshot>('/snapshot?view=workspace', 'GET', undefined, {
    [workspaceDeltaHeader]: '1',
  });
  expect(delta.result.kind).toBe('workspace-delta');
  expect(applyWorkspaceDelta(activeBase.result, delta.result)).toStrictEqual(current.result);
  expect(compact.artifactPages).toEqual({});
  expect(compact.approvals).toEqual([
    { ...consumed, compact: true, artifacts: artifacts.map((file) => ({ ...file, bytes: '' })) },
  ]);
  expect(compact.computerApprovals[0]).toMatchObject({
    compact: true,
    action: browser.action,
    page: {
      title: browser.page.title,
      text: '',
      screenshot: '',
      elements: [browser.page.elements![1]],
    },
    evidenceFiles: [
      'captured-page.jpg',
      'captured-page.txt',
      'upload-preview.txt',
      'upload-content.txt',
    ],
  });
  expect(compact.computerApprovals[0]).not.toHaveProperty('uploadContent');
  expect(JSON.stringify(compact)).not.toContain(browser.page.screenshot);
  expect(JSON.stringify(compact)).not.toContain(browser.uploadPreview);
  expect(JSON.stringify(compact)).not.toContain(artifacts[0]!.bytes);
  const packetPath = '/approvals/' + pending.id;
  const browserPath = '/computer-approvals/' + browser.id;
  expect((await request(packetPath)).result).toEqual({ approval: consumed, artifactPages: pages });
  expect((await request(browserPath)).result).toEqual({ approval: used });
  for (const path of [packetPath, browserPath])
    expect((await fetch(daemon.url + '/api' + path)).status).toBe(403);
  const full = (await request<Snapshot>('/snapshot')).result;
  expect(full.approvals).toEqual([consumed]);
  expect(full.computerApprovals).toEqual([used]);
  expect(full.events.find((e) => e.entityId === used.id)?.data).toEqual(used);
});
