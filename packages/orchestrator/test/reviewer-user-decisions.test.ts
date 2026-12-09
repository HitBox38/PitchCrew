import { adapters } from '@pitchcrew/adapters';
import type { Card, Run, RunContext, WritingCorrection } from '@pitchcrew/core';
import { promptFor } from '../../adapters/src/process.ts';
import { packet } from '../../board/test/fixtures/packet.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, confirmFixtureApplication, finish, setup } from './helpers/daemon.ts';
import * as documents from '../src/quality/documents.ts';
import { reviewSummary } from './helpers/review-summary.ts';

afterEach(cleanup);

const promotion = 'Promoted to Tech Lead in July 2026.';
const decision = 'Keep my heading with no promotion line.';
const note = 'At your direction, the heading has no promotion line.';

it('gives the Reviewer the recorded user decision and packet note to omit a Profile line, ranked above Profile completeness', async () => {
  const { daemon, request } = await setup();
  const profile = [{ name: 'profile.md', content: `Built React interfaces.\n${promotion}` }];
  await request('/profile', 'PUT', profile[0]);
  const card = daemon.service.createCard({ company: 'Fictional decisions', title: 'Engineer' });
  daemon.service.moveCard(card.id, 'shortlisted');
  await confirmFixtureApplication(request, card.id);
  daemon.service.board.move(card.id, 'drafting', 'user');
  await daemon.service.applyResult(
    card.id,
    daemon.service.board.get('role', 'writer'),
    { role: 'writer', packet: { ...packet, note } },
    profile,
  );
  const saved = daemon.service.board.get<Card>('card', card.id);
  const correction: WritingCorrection = {
    id: 'f0f0f0f0-0000-4000-8000-000000000001',
    cardId: card.id,
    messageId: 'f0f0f0f0-0000-4000-8000-000000000002',
    threadId: 'f0f0f0f0-0000-4000-8000-000000000003',
    instruction: decision,
    preference: 'Leave the promotion line out of the resume heading',
    scope: 'resume',
    packetDigest: 'fixture',
    before: { resume: saved.packet!.resume, coverLetter: saved.packet!.coverLetter },
    after: { resume: saved.packet!.resume, coverLetter: saved.packet!.coverLetter },
    retired: false,
    eligible: false,
    createdAt: new Date().toISOString(),
  };
  daemon.service.board.record('writing_correction', correction, 'user', 'Fixture correction');
  // Undone and never-applied corrections are one-off requests, not standing decisions.
  for (const [index, change] of [{ retired: true }, { after: undefined }].entries())
    daemon.service.board.record(
      'writing_correction',
      {
        ...correction,
        ...change,
        id: `f0f0f0f0-0000-4000-8000-00000000001${index}`,
        instruction: 'Add the promotion line back.',
      },
      'user',
      'Fixture correction',
    );
  vi.spyOn(documents, 'inspectPacketDocuments').mockResolvedValue({
    reports: [],
    errors: [],
    warnings: [],
    repairable: [],
  });
  let review: RunContext | undefined;
  vi.spyOn(adapters.demo, 'run').mockImplementation(async (context) => {
    review = context;
    return { role: 'reviewer', passed: true, feedback: [], summary: reviewSummary() };
  });
  const { result } = await request<Run>(`/cards/${card.id}/run`, 'POST', { roleId: 'reviewer' });
  await finish(request, result.id);

  expect(review!.purpose).toBe('application-review');
  expect(review!.userDecisions).toEqual([
    expect.objectContaining({ messageId: correction.messageId, decision, scope: 'resume' }),
  ]);
  const prompt = promptFor(review!);
  expect(prompt).toContain(promotion);
  expect(prompt).toContain(note);
  expect(prompt).toContain(JSON.stringify(decision));
  expect(prompt).not.toContain('Add the promotion line back.');
  expect(prompt).toContain(
    'Never fail the packet, request changes or ask for confirmation because it follows a recorded user decision',
  );
  expect(prompt).toContain(
    'a note alone never removes a qualification from a statement the packet keeps',
  );
});
