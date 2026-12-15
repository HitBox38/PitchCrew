import { reviewFixturePacket } from '../../board/test/fixtures/application-context.ts';
import {
  Board,
  digestArtifacts,
  jobSourceRevision,
  saveApplicationContext,
  assertConfirmedContext,
  assertReviewedContext,
} from '@pitchcrew/board';
import {
  cardInput,
  formHasQuestion,
  inspectedApplicationForm,
  type BrowserSnapshot,
  type Card,
  type SubmissionAttempt,
} from '@pitchcrew/core';
import { renderArtifacts } from '@pitchcrew/packet';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { packetExportFileName } from '@pitchcrew/core/packet-files';
import { packet } from '../../board/test/fixtures/packet.ts';
import { exportApprovedPacket } from '../src/index.ts';
import { ComputerManager, resolveSubmission } from '../src/computer.ts';
import type { ActionTarget } from '../src/computer/access-modes.ts';
import { currentExport } from '../src/computer/submissions.ts';
const fixture = async (formats: ('pdf' | 'docx')[] = []) => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-submitter-'));
  const board = new Board(join(directory, 'board.db'));
  const card = board.createCard(cardInput.parse({ company: 'Fixture Studio', title: 'Engineer' }));
  for (const state of ['shortlisted', 'drafting'] as const) board.move(card.id, state, 'user');
  board.updateCard(card.id, { packet }, 'writer', 'Fictional packet');
  for (const state of ['in_review', 'agreed'] as const) board.move(card.id, state, 'reviewer');
  reviewFixturePacket(board, card.id);
  const exported = board.requestApproval(card.id, await renderArtifacts(packet, formats));
  board.decideApproval(exported.id, true);
  const output = await exportApprovedPacket(board, directory, exported.id);
  const page: BrowserSnapshot = {
    url: 'https://example.com/apply',
    title: 'Fictional application',
    text: 'Resume Submit',
    screenshot: '',
    digest: 'before',
    controls: [
      {
        selector: '#resume',
        label: 'Resume',
        type: 'file',
        required: true,
        visible: false,
        disabled: false,
        accept: '.pdf,.docx',
        options: [],
      },
    ],
  };
  const driver = {
    validateApplicationValues: vi.fn(async () => {}),
    snapshot: vi.fn(async () => ({ ...page })),
    perform: vi.fn(
      async (
        _action: import('@pitchcrew/core').BrowserAction,
        _file?: { name: string; buffer: Buffer; mimeType?: string },
      ) => {},
    ),
    close: vi.fn(async () => {}),
  };
  const manager = new ComputerManager(board, directory, async () => driver);
  cleanup.push(async () => {
    await manager.close();
    board.close();
    expect(resolve(directory).startsWith(resolve(tmpdir(), 'pitchcrew-submitter-'))).toBe(true);
    await rm(directory, { recursive: true, force: true });
  });
  return {
    board,
    card,
    exported,
    manager,
    driver,
    page,
    output,
    scope: { runId: 'fictional-chat', roleId: 'writer' as const, cardId: card.id },
    signal: new AbortController().signal,
  };
};

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0)) await dispose();
});

it('rejects annotations when an inserted field takes an inspected positional selector', async () => {
  const { board, manager, scope, page } = await fixture();
  const selector = ':nth-match(:is(input,textarea,select), 1)';
  const resume = { ...page.controls![0]!, selector };
  page.controls = [resume];
  await manager.inspect(scope.runId);
  page.controls = [
    { ...resume, label: 'Portfolio' },
    { ...resume, selector: ':nth-match(:is(input,textarea,select), 2)' },
  ];
  const stale = { fields: [{ selector, condition: 'Resume only' }] };
  await expect(manager.assess(scope, stale)).rejects.toThrow(/controls changed/i);
  await expect(manager.assess(scope, stale)).rejects.toThrow(/controls changed/i);
  expect(board.list('form_assessment')).toEqual([]);
  const fresh = await manager.inspect(scope.runId);
  const saved = await manager.assess(scope, {
    fields: [{ selector: fresh.controls![1]!.selector, condition: 'Resume only' }],
  });
  expect(saved.fields.map((field) => field.condition)).toEqual(['', 'Resume only']);
});

it('preserves a legacy packet approval when reinspection adds choice groups and expires it when upload formats change', async () => {
  const { board, card, exported, manager, scope, page } = await fixture();
  const label = 'Can you work weekends?';
  const radios = ['Yes', 'No'].map((option) => ({
    selector: `#weekends-${option}`,
    label,
    type: 'radio',
    required: true,
    visible: true,
    disabled: false,
    accept: '',
    options: [option],
  }));
  page.controls!.push(...radios);
  const options = radios.map(({ selector }) => ({ selector }));
  await manager.assess(scope, {
    fields: [{ selector: '#resume', missingAnswer: 'Reviewed resume file' }, ...options],
  });
  const current = board.get<Card>('card', card.id);
  const context = current.applicationContext!;
  saveApplicationContext(
    board,
    card.id,
    jobSourceRevision(current),
    context.revision,
    {
      brief: context.brief,
      requirements: context.requirements,
      flagged: context.flagged,
      form: inspectedApplicationForm(current),
    },
    true,
  );
  board.record(
    'card',
    { ...board.get<Card>('card', card.id), state: 'agreed' },
    'user',
    'Fixture review',
  );
  const reviewed = reviewFixturePacket(board, card.id);
  const packetFit = {
    score: 80,
    reasons: ['Relevant experience'],
    fitReasons: [],
    packetDigest: reviewed.packetReview!.packetDigest,
    contextRevision: reviewed.packetContextRevision!,
    runId: 'fixture-evaluation',
    evaluatedAt: reviewed.updatedAt,
  };
  board.updateCard(card.id, { packetFit }, 'scout', 'Evaluated fixture packet');
  const approval = board.requestApproval(card.id);
  board.decideApproval(approval.id, true);
  page.controls = [page.controls![0]!, ...radios.map((radio) => ({ ...radio, choiceGroup: 0 }))];
  await manager.assess(scope, {
    fields: [
      { selector: '#resume', condition: 'Shown after choosing an application method' },
      ...options,
    ],
    uninspected: ['Questions on the next page'],
  });
  expect(board.get<{ status: string }>('approval', approval.id).status).toBe('approved');
  const refreshed = board.get<Card>('card', card.id);
  expect(refreshed.packetFit).toEqual(packetFit);
  expect(assertReviewedContext(refreshed)).toEqual(reviewed.applicationContext);
  expect(formHasQuestion(refreshed.applicationContext!.form, label)).toBe(false);
  expect(formHasQuestion(inspectedApplicationForm(refreshed), label)).toBe(true);
  page.controls![0]!.accept = '.docx';
  await manager.assess(scope, { fields: [{ selector: '#resume' }] });
  expect(board.get<{ status: string }>('approval', approval.id).status).toBe('rejected');
  expect(board.get<Card>('card', card.id).packetReview).toBeUndefined();
  expect(board.get<Card>('card', card.id).packetFit).toBeUndefined();
  expect(() => assertConfirmedContext(board.get<Card>('card', card.id))).toThrow(
    'Review the latest form inspection',
  );
  const changed = board.get<Card>('card', card.id);
  saveApplicationContext(
    board,
    card.id,
    jobSourceRevision(changed),
    changed.applicationContext!.revision,
    {
      brief: context.brief,
      requirements: context.requirements,
      flagged: context.flagged,
      form: inspectedApplicationForm(changed),
    },
    true,
  );
  expect(board.get<Card>('card', card.id).state).toBe('changes_requested');
  reviewFixturePacket(board, card.id);
  expect(() => currentExport(board, card.id, exported.id)).toThrow(
    'Exported application context is stale',
  );
  board.rebuild();
  expect(board.get<{ status: string }>('approval', approval.id).status).toBe('rejected');
});

it('rejects a blank application page before saving an assessment', async () => {
  const { board, card, manager, scope, driver, page } = await fixture();
  const token = {
    ...page.controls![0]!,
    selector: '#g-recaptcha-response',
    label: 'Fictional token',
    required: false,
    accept: '',
  };
  for (const controls of [
    [],
    [{ ...token, type: 'hidden' }],
    [{ ...token, type: 'textarea' }],
    [{ ...token, type: 'submit', visible: true }],
    [{ ...token, type: 'text', visible: true, disabled: true }],
  ]) {
    driver.snapshot.mockResolvedValueOnce({
      url: 'https://jobs.ashbyhq.com/fictional/application',
      title: '',
      text: '',
      screenshot: '',
      digest: 'blank-page',
      controls,
    });
    await expect(
      manager.assess(scope, { fields: [], blockers: ['The application page rendered blank.'] }),
    ).rejects.toThrow('No application controls');
  }
  expect(board.list('form_assessment')).toEqual([]);
  expect(board.get<Card>('card', card.id).formAssessments).toBeUndefined();
  await expect(manager.assess(scope, { fields: [] })).resolves.toMatchObject({
    fields: [{ selector: '#resume', type: 'file', visible: false, assessed: false }],
  });
});

it('persists only server-inspected fields and clearly separates conditional annotations and unknown sections', async () => {
  const { board, card, manager, scope, page } = await fixture();
  page.controls!.push({ ...page.controls![0], selector: '#name', label: 'Name', type: 'text' });
  await expect(manager.assess(scope, { fields: [{ selector: '#invented' }] })).rejects.toThrow(
    'server-inspected',
  );
  const assessment = await manager.assess(scope, {
    fields: [
      {
        selector: '#resume',
        condition: 'Shown after selecting applicant type',
        missingAnswer: 'Approved PDF',
      },
    ],
    blockers: ['Sign in manually'],
    uninspected: ['After sign-in'],
  });
  expect(assessment.fields[0]).toMatchObject({
    required: true,
    visible: false,
    accept: '.pdf,.docx',
    condition: 'Shown after selecting applicant type',
  });
  expect(assessment.page).not.toHaveProperty('screenshot');
  expect(assessment.fields[1]).toMatchObject({
    selector: '#name',
    assessed: false,
    required: true,
  });
  await expect(
    manager.assess(scope, { fields: [{ selector: '#resume' }, { selector: '#resume' }] }),
  ).rejects.toThrow('Duplicate');
  board.rebuild();
  expect(board.get<Card>('card', card.id).formAssessments).toEqual([assessment]);
  await expect(manager.assess({ ...scope, cardId: null }, { fields: [] })).rejects.toThrow(
    'Attach',
  );
});

it('saves confirmation evidence and form requirements from page text, so a failing image cannot block them', async () => {
  const { board, card, exported, manager, driver, scope, signal, page } = await fixture();
  // A native guest once failed every image of a scrolled form, while text inspection worked.
  let imagesFail = false;
  driver.snapshot.mockImplementation(async (options?: { includeImage?: boolean }) => {
    if (imagesFail && options?.includeImage !== false)
      throw new Error('screenshot: Protocol error (Page.captureScreenshot): UnknownVizError');
    return { ...page };
  });
  // Approval requests still show the user the page, so they still take its image.
  const approval = await manager.request(
    scope,
    { kind: 'click', selector: '#submit', purpose: 'submission', exportApprovalId: exported.id },
    'Submit exact exported fictional packet',
  );
  manager.decide(approval.id, true);
  await manager.execute(scope.runId, approval.id, signal, () => {}, 0);
  imagesFail = true;
  page.controls = [{ ...page.controls![0]!, label: 'Replacement field' }];
  page.text = 'Your application was received.';
  page.digest = 'confirmation';
  const attempt = board.list<SubmissionAttempt>('submission_attempt')[0];
  await expect(
    manager.capture(scope, attempt.id, 'Your application was received.'),
  ).resolves.toMatchObject({ evidence: 'Your application was received.' });
  await expect(manager.assess(scope, { fields: [{ selector: '#resume' }] })).rejects.toThrow(
    /controls changed/i,
  );
  await manager.inspect(scope.runId, { includeImage: false });
  const assessment = await manager.assess(scope, { fields: [{ selector: '#resume' }] });
  expect(board.get<Card>('card', card.id).formAssessments).toEqual([assessment]);
});

it('recovers after a run ends using explicit user external evidence without reversing later tracked status', async () => {
  const { board, card, exported, manager, scope, signal } = await fixture();
  const approval = await manager.request(
    scope,
    {
      kind: 'press',
      selector: '#submit',
      key: 'Enter',
      purpose: 'submission',
      exportApprovalId: exported.id,
    },
    'Submit reviewed packet',
  );
  manager.decide(approval.id, true);
  await manager.execute(scope.runId, approval.id, signal, () => {}, 0);
  await manager.stop(scope.runId);
  const attempt = board.list<SubmissionAttempt>('submission_attempt')[0];
  board.move(card.id, 'submitted', 'user', 'Verified tracking update');
  board.move(card.id, 'screening', 'user', 'Later stage already tracked');
  const next = resolveSubmission(board, attempt.id, true, 'User externally checked receipt', {
    url: 'https://example.com/confirmation',
    evidence: 'Application received; reference FICTIONAL-99',
    verified: true,
  });
  expect(next.externalConfirmation).toMatchObject({
    provenance: 'user',
    evidence: expect.stringContaining('FICTIONAL-99'),
  });
  expect(board.get<Card>('card', card.id).state).toBe('screening');
  board.rebuild();
  expect(board.get<SubmissionAttempt>('submission_attempt', attempt.id).status).toBe('confirmed');
});

it('rejects stale packet recovery and active competing workflows without changing the receipt', async () => {
  const { board, card, exported, manager, scope, signal } = await fixture();
  const approval = await manager.request(
    scope,
    { kind: 'click', selector: '#submit', purpose: 'submission', exportApprovalId: exported.id },
    'Submit',
  );
  manager.decide(approval.id, true);
  await manager.execute(scope.runId, approval.id, signal, () => {}, 0);
  const attempt = board.list<SubmissionAttempt>('submission_attempt')[0];
  const external = {
    url: 'https://example.com/confirmation',
    evidence: 'Fictional confirmation',
    verified: true as const,
  };
  board.record(
    'run',
    {
      id: 'competing',
      cardId: card.id,
      roleId: 'writer',
      mode: 'workflow',
      runtime: 'demo',
      status: 'running',
      message: '',
      startedAt: '',
      finishedAt: null,
    },
    'user',
    'Competing fixture run',
  );
  expect(() => resolveSubmission(board, attempt.id, true, 'Verify', external)).toThrow('competing');
  board.record(
    'run',
    {
      id: 'competing',
      cardId: card.id,
      roleId: 'writer',
      mode: 'workflow',
      runtime: 'demo',
      status: 'completed',
      message: '',
      startedAt: '',
      finishedAt: '',
    },
    'user',
    'End fixture run',
  );
  board.updateCard(
    card.id,
    { packet: { ...packet, resume: 'Changed after submission' } },
    'writer',
    'Fictional stale packet',
  );
  expect(() => resolveSubmission(board, attempt.id, true, 'Verify', external)).toThrow(
    'current packet',
  );
  expect(board.get<SubmissionAttempt>('submission_attempt', attempt.id).status).toBe('uncertain');
});

it('consumes submission approval with a durable uncertain attempt before side effects and blocks every retry path', async () => {
  const { board, exported, manager, driver, scope, signal, page, card } = await fixture();
  const approval = await manager.request(
    scope,
    { kind: 'click', selector: '#submit', purpose: 'submission', exportApprovalId: exported.id },
    'Submit exact exported fictional packet',
  );
  manager.decide(approval.id, true);
  driver.perform.mockImplementationOnce(async () => {
    expect(board.list<SubmissionAttempt>('submission_attempt')).toHaveLength(1);
    throw new Error('Network outcome unknown');
  });
  await expect(manager.execute(scope.runId, approval.id, signal, () => {}, 0)).rejects.toThrow(
    'unknown',
  );
  const attempt = board.list<SubmissionAttempt>('submission_attempt')[0];
  expect(attempt.status).toBe('uncertain');
  await expect(
    manager.request(scope, { kind: 'click', selector: '#submit' }, 'Omitted purpose'),
  ).rejects.toThrow('uncertain');
  await expect(
    manager.request(scope, { kind: 'press', selector: '#form', key: 'Enter' }, 'Keyboard retry'),
  ).rejects.toThrow('uncertain');
  expect(() => resolveSubmission(board, attempt.id, true, 'Confirm')).toThrow('Capture');
  await expect(manager.capture(scope, attempt.id, 'Invented confirmation')).rejects.toThrow(
    'quotation',
  );
  page.text = 'Your application was received. Reference FICTION-123';
  page.digest = 'confirmation';
  await manager.capture(scope, attempt.id, 'Your application was received.');
  expect(board.get<Card>('card', card.id).state).toBe('awaiting_approval');
  resolveSubmission(board, attempt.id, true, 'User verified fictional receipt');
  expect(board.get<Card>('card', card.id).state).toBe('submitted');
  board.rebuild();
  expect(board.get<SubmissionAttempt>('submission_attempt', attempt.id)).toMatchObject({
    status: 'confirmed',
    packetDigest: exported.digest,
    evidence: 'Your application was received.',
  });
  await expect(
    manager.request(
      scope,
      { kind: 'click', selector: '#submit', purpose: 'submission', exportApprovalId: exported.id },
      'Duplicate confirmed',
    ),
  ).rejects.toThrow('awaiting-approval');
});

it('automatically uploads reviewed bytes and records the marked submission in Full access', async () => {
  const { board, exported, manager, driver, scope, signal } = await fixture();
  manager.browsers.bind({ ...scope, taskId: 'full-access-task', mode: 'full' });
  const upload = await manager.request(
    scope,
    { kind: 'upload', selector: '#resume', exportApprovalId: exported.id, file: 'resume.md' },
    'Attach the reviewed resume',
  );
  expect(upload).toMatchObject({ status: 'approved', automatic: true, mode: 'full' });
  await manager.execute(scope.runId, upload.id, signal, () => {}, 0);
  // Exact reviewed bytes, and no preparation write guard (the third argument).
  expect(driver.perform).toHaveBeenLastCalledWith(
    upload.action,
    expect.objectContaining({
      name: packetExportFileName(packet.resume, 'resume.md'),
      buffer: Buffer.from(packet.resume),
    }),
  );
  const submission = await manager.request(
    scope,
    { kind: 'click', selector: '#submit', purpose: 'submission', exportApprovalId: exported.id },
    'Submit exact exported fictional packet',
  );
  expect(submission).toMatchObject({ status: 'approved', automatic: true, mode: 'full' });
  expect(board.list<SubmissionAttempt>('submission_attempt')).toHaveLength(0);
  driver.perform.mockImplementationOnce(async () => {
    expect(board.list<SubmissionAttempt>('submission_attempt')).toMatchObject([
      { status: 'uncertain', computerApprovalId: submission.id },
    ]);
  });
  expect(await manager.execute(scope.runId, submission.id, signal, () => {}, 0)).toMatchObject({
    status: 'consumed',
  });
  // The uncertain attempt stops every further action, including ones the mode would allow.
  await expect(
    manager.request(scope, { kind: 'scroll', selector: 'body', deltaY: 200 }, 'Look around'),
  ).rejects.toThrow('uncertain');
});

it.each(['edits', 'auto', 'full'] as const)(
  'requires reviewed answers for automatic choices in %s',
  async (mode) => {
    const { manager, driver, scope, signal } = await fixture();
    manager.browsers.bind({ ...scope, taskId: 'choice-task', mode });
    const request = () =>
      manager.request(scope, { kind: 'click', selector: '#answer' }, 'Choose a form answer');
    let choice: ActionTarget = {
      control: 'choice',
      name: 'No',
      names: ['No'],
      value: 'no',
      href: '',
      form: 'post',
      small: false,
      credential: false,
      nested: [],
    };
    const unreviewedChoice = choice;
    Object.assign(driver, { actionTarget: vi.fn(async () => choice) });
    if (mode === 'full') {
      await expect(request()).rejects.toThrow('unreviewed answer');
    } else {
      const unreviewed = await request();
      expect(unreviewed).toMatchObject({ status: 'pending' });
      manager.decide(unreviewed.id, false);
    }
    choice = {
      ...choice,
      name: 'Built React interfaces.',
      names: ['Built React interfaces.'],
      value: 'on',
    };
    const reviewed = await request();
    expect(reviewed).toMatchObject({ status: 'approved', automatic: true, mode });
    if (mode === 'full') {
      choice = unreviewedChoice;
      await expect(manager.execute(scope.runId, reviewed.id, signal, () => {}, 0)).rejects.toThrow(
        'unreviewed answer',
      );
      expect(driver.perform).not.toHaveBeenCalled();
    }
  },
);

it('uploads exact binary bytes with binary hash/MIME and rejects changed bytes and stale packets', async () => {
  const { board, card, exported, manager, driver, scope, signal, output } = await fixture([
    'pdf',
    'docx',
  ]);
  const action = {
    kind: 'upload',
    selector: '#resume',
    exportApprovalId: exported.id,
    file: 'resume.pdf',
  };
  const approval = await manager.request(scope, action, 'Upload approved PDF');
  expect(approval.uploadContent).toBeUndefined();
  expect(approval.uploadDigest).toBe(
    exported.artifacts?.find((artifact) => artifact.name === 'resume.pdf')?.digest,
  );
  manager.decide(approval.id, true);
  await manager.execute(scope.runId, approval.id, signal, () => {}, 0);
  expect(driver.perform.mock.calls[0]?.[1]).toMatchObject({ mimeType: 'application/pdf' });
  const next = await manager.request(scope, action, 'PDF retry');
  manager.decide(next.id, true);
  await writeFile(
    join(output, packetExportFileName(packet.resume, 'resume.pdf')),
    Buffer.from([0x80, 0x81]),
  );
  await expect(manager.execute(scope.runId, next.id, signal, () => {}, 0)).rejects.toThrow(
    'file changed',
  );
  board.updateCard(
    card.id,
    { packet: { ...packet, resume: 'New unreviewed packet' } },
    'writer',
    'Changed packet',
  );
  await expect(
    manager.request(scope, { ...action, file: 'resume.docx' }, 'Stale DOCX'),
  ).rejects.toThrow('fresh review');
  expect(driver.perform).toHaveBeenCalledTimes(1);
});

it('rejects artifact manifest tampering and resolves uncertain attempts only by a user decision', async () => {
  const { board, exported, manager, scope, signal, driver } = await fixture(['docx']);
  const approval = await manager.request(
    scope,
    { kind: 'click', selector: '#submit', purpose: 'submission', exportApprovalId: exported.id },
    'Submit',
  );
  manager.decide(approval.id, true);
  await manager.execute(scope.runId, approval.id, signal, () => {}, 0);
  const attempt = board.list<SubmissionAttempt>('submission_attempt')[0];
  resolveSubmission(board, attempt.id, false, 'User checked no submission occurred');
  expect(
    (await manager.request(scope, { kind: 'click', selector: '#next' }, 'Resume browsing')).status,
  ).toBe('pending');
  const original = board.get<import('@pitchcrew/core').Approval>('approval', exported.id);
  const artifacts = original.artifacts!.map((artifact) => ({ ...artifact, bytes: 'AA==' }));
  expect(digestArtifacts(artifacts)).not.toBe(original.artifactDigest);
  board.record('approval', { ...original, artifacts }, 'user', 'Fictional corruption');
  await manager.stop(scope.runId);
  const other = { ...scope, runId: 'fresh-run' };
  await expect(
    manager.request(
      other,
      { kind: 'upload', selector: '#resume', exportApprovalId: original.id, file: 'resume.docx' },
      'Changed manifest',
    ),
  ).rejects.toThrow('artifacts changed');
  expect(driver.perform).toHaveBeenCalledTimes(1);
});
