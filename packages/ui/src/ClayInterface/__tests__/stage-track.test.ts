import { describe, expect, it, vi } from 'vitest';
import type { Approval, Card, Snapshot } from '@pitchcrew/core';
import type { CardDetailsModel } from '@/components/CardDetails/types.ts';

const store = vi.hoisted(() => ({ data: null as unknown }));
vi.mock('@/WorkspaceStore/index.ts', () => ({
  useWorkspaceStore: (select: (state: { data: unknown }) => unknown) => select(store),
}));

const { jobNextAction } = await import('@/components/CardDetails/next-action.ts');

const packet = { resume: 'Resume', coverLetter: '', formAnswers: '', note: '', claims: [] };

const job = (fields: Partial<Card> = {}) =>
  ({
    id: 'job',
    company: 'Acme (fictional)',
    title: 'Engineer',
    state: 'awaiting_approval',
    fit: 80,
    location: '',
    owner: null,
    packet,
    packetReview: { runId: 'review-run', contextRevision: 'r1' },
    applicationContext: {
      revision: 'r1',
      confirmedRevision: 'r1',
      confirmedAt: '2026-11-01T00:00:00.000Z',
      requirements: [],
      createdAt: '2026-11-01T00:00:00.000Z',
    },
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...fields,
  }) as unknown as Card;

const approval = (fields: Partial<Approval> = {}) =>
  ({
    id: 'approval',
    cardId: 'job',
    action: 'export_packet',
    digest: 'd',
    packet,
    contextRevision: 'r1',
    status: 'pending',
    createdAt: '2026-11-02T00:00:00.000Z',
    decidedAt: null,
    ...fields,
  }) as Approval;

const exportedFiles = {
  status: 'consumed',
  decidedAt: '2026-11-02T01:00:00.000Z',
  exportDirectory: '/fictional/exports/acme',
} as const;

const fixtures = {
  pending: approval(),
  approved: approval({ status: 'approved', decidedAt: '2026-11-02T01:00:00.000Z' }),
  manual: approval({ ...exportedFiles, submission: { method: 'manual' } }),
  agent: approval({
    ...exportedFiles,
    submission: { method: 'agent', roleId: 'submitter', requestId: 'prep' },
  } as Partial<Approval>),
};

const snapshot = (approvals: Approval[], fields: Partial<Snapshot> = {}, card = job()) =>
  ({
    cards: [card],
    roles: [
      { id: 'reviewer', name: 'Reviewer', enabled: true },
      { id: 'submitter', name: 'Submitter', enabled: true },
    ],
    runs: [{ id: 'review-run', roleId: 'reviewer', cardId: 'job', status: 'completed' }],
    approvals,
    computerApprovals: [],
    conversations: [{ id: 'chat', cardId: 'job' }],
    ...fields,
  }) as unknown as Snapshot;

const model = (card: Card, data: Snapshot, patch: Partial<CardDetailsModel> = {}) =>
  ({
    card,
    data: { ...data, runtimes: [], profile: [] },
    brief: { loaded: { context: {} }, confirmed: true, draft: { requirements: [] } },
    agents: [],
    exported: true,
    busy: false,
    act: vi.fn(),
    openApplication: vi.fn(),
    setTab: vi.fn(),
    openPacket: vi.fn(),
    ...patch,
  }) as unknown as CardDetailsModel;

describe('job details footer at the handoff', () => {
  it('continues the application on Home and keeps recording secondary', () => {
    const next = model(job(), snapshot([fixtures.manual]));
    const action = jobNextAction(next);
    expect(action.label).toBe('Open on Home');
    expect(action.hint).toContain('Nothing has been sent');
    expect(action.hint).toContain('only after you’ve applied');
    action.perform();
    expect(next.openPacket).toHaveBeenCalledOnce();
    expect(next.act).not.toHaveBeenCalled();
    const [record] = action.alternates ?? [];
    expect(record?.label).toBe('Record manual submission');
    record?.perform();
    expect(next.act).toHaveBeenCalledWith(
      '/cards/job/move',
      { state: 'submitted' },
      'Recorded your manual submission',
    );
  });

  it('never offers recording while an agent prepares, and words an approved packet', () => {
    const preparing = jobNextAction(model(job(), snapshot([fixtures.agent])));
    expect(preparing.label).toBe('Open on Home');
    expect(preparing.alternates).toBeUndefined();
    expect(preparing.hint).toContain('Check its progress and any approval requests on Home.');
    const thread = model(job(), snapshot([fixtures.agent]));
    const next = jobNextAction({ ...thread, packetLocation: 'in Needs you' });
    expect(next.label).toBe('View queue');
    expect(next.hint).toContain('Check for approval requests in Needs you.');
    const approved = model(job(), snapshot([fixtures.approved]), { exported: false });
    expect(jobNextAction(approved)).toMatchObject({
      label: 'Open on Home',
      hint: expect.stringContaining('Choose how to apply'),
    });
    expect(
      jobNextAction(model(job(), snapshot([fixtures.pending]), { exported: false })).label,
    ).toBe('Open on Home');
    const uncertain = job({
      submissionAttempts: [{ exportApprovalId: 'approval', status: 'uncertain' }],
    } as Partial<Card>);
    // Without captured confirmation the dock opens the evidence rather than claiming to verify.
    expect(jobNextAction(model(uncertain, snapshot([fixtures.agent], {}, uncertain))).label).toBe(
      'Check submission evidence',
    );
  });
});
