import { adapters } from '@pitchcrew/adapters';
import {
  assertConfirmedContext,
  jobSourceRevision,
  saveApplicationContext,
} from '@pitchcrew/board';
import {
  cardInput,
  inspectedApplicationForm,
  type Card,
  type ComputerApproval,
  type ExtractedJob,
  type Role,
  type Run,
  type Snapshot,
} from '@pitchcrew/core';
import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  confirmFixtureApplication,
  finish,
  setup,
  waitForSnapshot,
} from './helpers/daemon.ts';
import { formAssessment } from '../../board/test/fixtures/form.ts';
import { reviewFixturePacket } from '../../board/test/fixtures/application-context.ts';
import { packet } from '../../board/test/fixtures/packet.ts';
import { submitterCard } from '../src/crew/application-context/answer-view.ts';
import { reviewSummary } from './helpers/review-summary.ts';

afterEach(cleanup);
it('reconciles the Submitter brief only for the exact current review and preserves stored evidence', async () => {
  const { daemon, request } = await setup();
  const { board } = daemon.service;
  const card = daemon.service.createCard({ company: 'Fictional', title: 'Engineer' });
  const assessment = formAssessment(card.id);
  const question = 'Available on weekends?';
  assessment.fields = ['Yes', 'No'].map((option) => ({
    ...assessment.fields[1]!,
    label: question,
    type: 'radio',
    choiceGroup: 0,
    selector: '#' + option,
    options: [option],
    missingAnswer: 'Confirm availability',
  }));
  board.updateCard(card.id, { formAssessments: [assessment] }, 'submitter', 'Inspected');
  await confirmFixtureApplication(request, card.id);
  board.updateCard(
    card.id,
    { packet: { ...packet, formAnswers: '**Available on weekends?** Yes' } },
    'writer',
    'Draft',
  );
  const reviewed = reviewFixturePacket(board, card.id);
  const visible = submitterCard(reviewed);
  const view = visible.applicationContext!;
  expect(view.requirements).toContainEqual(
    expect.objectContaining({ question, answer: 'Yes', personal: true }),
  );
  expect(view.form).toMatchObject({ fields: [{ missingAnswer: '' }, { missingAnswer: '' }] });
  expect(visible.formAssessments?.at(-1)?.fields[0]).toMatchObject({
    selector: '#Yes',
    missingAnswer: '',
  });
  expect(JSON.stringify(view)).not.toContain('#Yes');
  expect(reviewed.formAssessments?.at(-1)?.fields[0]?.missingAnswer).toBe('Confirm availability');
  expect(assertConfirmedContext(reviewed).requirements).toEqual([]);
  expect(reviewed.applicationContext!.form).toMatchObject({
    fields: [{ missingAnswer: 'Confirm availability' }, { missingAnswer: 'Confirm availability' }],
  });
  expect(submitterCard({ ...reviewed, packet }).applicationContext).toEqual(
    reviewed.applicationContext,
  );
});

it('shows reviewed field answers alongside a saved radio answer that still needs clarification', async () => {
  const { daemon } = await setup();
  const { board } = daemon.service;
  const card = daemon.service.createCard({ company: 'Fictional', title: 'Engineer' });
  const assessment = formAssessment(card.id);
  const field = assessment.fields[1]!;
  const question = 'Can you travel?';
  assessment.fields = [
    { ...field, label: 'When can you start?', selector: '#start' },
    {
      ...field,
      label: 'Office',
      selector: '#office',
      type: 'select-one',
      options: ['South', 'North'],
    },
    ...['Yes, every week', 'No'].map((option, index) => ({
      ...field,
      label: question,
      type: 'radio',
      choiceGroup: 0,
      options: [option],
      selector: '#travel-' + index,
      missingAnswer: '',
    })),
  ];
  const inspected = board.updateCard(
    card.id,
    { formAssessments: [assessment] },
    'submitter',
    'Inspected',
  );
  const saved = { id: 'travel', question, personal: true, required: true, answer: 'Yes' };
  saveApplicationContext(
    board,
    card.id,
    jobSourceRevision(card),
    null,
    {
      brief: { companyContext: '', responsibilities: [], qualifications: [], constraints: [] },
      requirements: [saved],
      flagged: [],
      form: inspectedApplicationForm(inspected),
    },
    true,
  );
  const formAnswers = '**When can you start?** _Next Monday_\n**Office:** North';
  board.updateCard(card.id, { packet: { ...packet, formAnswers } }, 'writer', 'Draft');
  const reviewed = reviewFixturePacket(board, card.id);
  const visible = submitterCard(reviewed);
  expect(visible.applicationContext?.requirements).toMatchObject([
    saved,
    { question: 'When can you start?', answer: 'Next Monday' },
    { question: 'Office', answer: 'North' },
  ]);
  const fields = [
    { missingAnswer: '' },
    { missingAnswer: '' },
    { missingAnswer: expect.stringContaining('saved answer') },
    { missingAnswer: '' },
  ];
  expect(visible.applicationContext?.form).toMatchObject({ fields });
  expect(visible.formAssessments?.at(-1)).toMatchObject({ fields });
  expect(assertConfirmedContext(reviewed).requirements).toEqual([saved]);
});

it('lets the Writer ask a required radio question with a separate control per option', async () => {
  const { daemon, request } = await setup();
  const { service } = daemon;
  await service.saveProfile('profile.md', '- Built a React interface.');
  const card = service.createCard({ company: 'Fictional', title: 'Engineer' });
  service.moveCard(card.id, 'shortlisted');
  const question = 'Can you work weekends?';
  const assessment = formAssessment(card.id);
  assessment.fields.push(
    ...['Yes', 'No'].map((option) => ({
      selector: '#' + option,
      label: question,
      type: 'radio',
      choiceGroup: 0,
      group: { role: 'radiogroup' as const, label: question, required: true },
      required: true,
      visible: true,
      disabled: false,
      assessed: true,
      accept: '',
      options: [option],
      condition: '',
      missingAnswer: '',
    })),
  );
  service.board.updateCard(
    card.id,
    { formAssessments: [assessment] },
    'submitter',
    'Inspected form',
  );
  await confirmFixtureApplication(request, card.id);
  const writer = vi.spyOn(adapters.demo, 'run').mockImplementationOnce(async (context) => {
    await service.agentCall(context.mcp.env.PITCHCREW_RUN_TOKEN!, 'ask_user', { question });
    throw new Error('End question turn');
  });
  const started = await request<Run>(`/cards/${card.id}/draft`, 'POST', { roleId: 'writer' });
  expect(started.response.status).toBe(200);
  const snapshot = await waitForSnapshot(request, (s) =>
    s.runs.some((run) => run.id === started.result.id && run.status !== 'running'),
  );
  const run = snapshot.runs.find((entry) => entry.id === started.result.id)!;
  expect(run.status, run.message).toBe('waiting');
  const saved = snapshot.userInputs!.find((input) => input.runId === run.id)!;
  expect(saved).toMatchObject({
    question,
    roleId: 'writer',
    status: 'pending',
    applicationContextRevision: run.contextRevision,
  });
  const answer = await request(`/user-input/${saved.id}/answer`, 'POST', { text: 'Yes' });
  expect(answer.response.status).toBe(202);
  await waitForSnapshot(request, (s) =>
    s.runs.some(
      (entry) =>
        entry.purpose === 'application-draft' &&
        entry.id !== run.id &&
        entry.status === 'completed',
    ),
  );
  expect(writer.mock.calls[1]?.[0].userAnswers).toContainEqual(
    expect.objectContaining({ question, answer: 'Yes' }),
  );
});

it('offers a replacement form in the pending brief and adopts it with one confirmation', async () => {
  const fields = formAssessment('fixture').fields;
  const { daemon, request } = await setup(false, {
    browserLaunch: async () => ({
      snapshot: async () => ({
        ...formAssessment('fixture').page,
        screenshot: '',
        controls: fields,
      }),
      perform: async () => {},
      close: async () => {},
    }),
  });
  const { service } = daemon;
  const { board } = service;
  const card = service.createCard({
    company: 'Fictional',
    title: 'Engineer',
    url: 'https://example.com/apply',
  });
  board.move(card.id, 'shortlisted', 'user');
  board.updateCard(
    card.id,
    {
      formAssessments: [{ ...formAssessment(card.id), fields: fields.slice(0, 1) }],
    },
    'submitter',
    'Saved partial fixture inspection',
  );
  const old = saveApplicationContext(
    board,
    card.id,
    jobSourceRevision(card),
    null,
    {
      brief: { companyContext: '', responsibilities: [], qualifications: [], constraints: [] },
      requirements: [],
      flagged: [],
      form: inspectedApplicationForm(board.get<Card>('card', card.id)),
    },
    true,
  ).applicationContext!;
  const thread = service.createConversation({
    title: 'Inspect again',
    participants: ['submitter'],
    cardId: card.id,
  });
  const chat = vi.spyOn(adapters.demo, 'chat').mockImplementation(async (context) => {
    const token = context.mcp.env.PITCHCREW_RUN_TOKEN!;
    await service.agentCall(token, 'computer_inspect', {});
    await expect(
      service.agentCall(token, 'assess_form', {
        input: { fields: fields.map(({ selector }) => ({ selector })) },
      }),
    ).resolves.toMatchObject({ briefReview: 'required' });
    await expect(
      service.agentCall(token, 'card', {
        input: { field: 'briefDecision.context.form' },
      }),
    ).resolves.toMatchObject({
      value: {
        status: 'inspected',
        fields: [{ type: 'file' }, { type: 'textarea' }],
        blockers: [],
      },
    });
    expect(board.get<Card>('card', card.id).applicationContext).toEqual(old);
    return { reply: 'Review the changed inspection in Brief and requirements.' };
  });
  const send = await request(`/conversations/${thread.id}/messages`, 'POST', {
    content: 'Inspect the form again.',
  });
  expect(send.response.status).toBe(202);
  const inspected = await waitForSnapshot(request, (s) =>
    s.runs.some((run) => run.threadId === thread.id && run.status !== 'running'),
  );
  const run = inspected.runs.find((entry) => entry.threadId === thread.id)!;
  expect(run.status, run.message).toBe('completed');
  expect(chat).toHaveBeenCalledOnce();
  const { briefDecision } = (await service.externalCall('read_job', { cardId: card.id })) as {
    briefDecision: { context: ExtractedJob };
  };
  const confirmed = await request(`/cards/${card.id}/application-context/confirm`, 'POST', {
    sourceRevision: old.sourceRevision,
    expectedRevision: old.revision,
    context: briefDecision.context,
  });
  expect(confirmed.response.status).toBe(200);
  const adopted = assertConfirmedContext(board.get<Card>('card', card.id));
  expect(adopted.form).toEqual(briefDecision.context.form);
  expect(adopted.revision).not.toBe(old.revision);
  expect(await service.externalCall('read_job', { cardId: card.id })).toMatchObject({
    briefDecision: null,
  });
});

it('inspects before drafting and carries confirmed fields through isolated extraction, Writer and Reviewer tools', async () => {
  const fields = formAssessment('fixture').fields;
  const driver = {
    snapshot: vi.fn(async () => ({
      ...formAssessment('fixture').page,
      screenshot: '',
      controls: fields,
    })),
    perform: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
  const { daemon, request } = await setup(false, { browserLaunch: async () => driver });
  await daemon.service.saveProfile('profile.md', 'Built a React interface.');
  const card = daemon.service.board.createCard(
    cardInput.parse({
      company: 'Fictional',
      title: 'Engineer',
      url: 'https://example.com/apply',
    }),
  );
  daemon.service.board.move(card.id, 'shortlisted', 'user');
  const brief: ExtractedJob = {
    brief: {
      companyContext: '',
      responsibilities: ['Build interfaces'],
      qualifications: [],
      constraints: [],
    },
    requirements: [
      {
        id: 'availability',
        question: 'When could you start?',
        required: true,
        personal: true,
        answer: '',
      },
    ],
    flagged: [],
  };
  const initial = (
    await request<{ sourceRevision: string }>(`/cards/${card.id}/application-context`)
  ).result;
  const blocked = await request(`/cards/${card.id}/application-context/confirm`, 'POST', {
    sourceRevision: initial.sourceRevision,
    expectedRevision: null,
    context: brief,
  });
  expect(blocked.response.status).toBe(400);
  expect(
    (await request(`/cards/${card.id}/draft`, 'POST', { roleId: 'writer' })).response.status,
  ).toBe(400);
  const chat = vi.spyOn(adapters.demo, 'chat').mockImplementation(async (context) => {
    const token = context.mcp.env.PITCHCREW_RUN_TOKEN!;
    if (context.purpose === 'source-extraction') {
      expect(context.sourceText).toContain('.pdf,.docx');
      expect(context.sourceText).not.toMatch(
        /RAW-BROWSER-TEXT|entered-value@example.com|#motivation/,
      );
      expect(context.profile).toEqual([]);
      return { reply: JSON.stringify(brief) };
    }
    expect(context.messages.at(-1)?.content).toContain('BEFORE packet drafting');
    expect(context.messages.at(-1)?.content).toContain(
      'it returns at once when your browser mode approves the action',
    );
    await daemon.service.agentCall(token, 'computer_inspect', {});
    const { approval } = (await daemon.service.agentCall(token, 'computer_request', {
      input: { kind: 'navigate', url: card.url },
      reason: 'Inspect the application before drafting',
    })) as { approval: ComputerApproval };
    const run = daemon.service.board.get<Run>('run', approval.runId);
    expect(run).toMatchObject({ mode: 'chat', roleId: 'submitter', cardId: card.id });
    expect(approval).toMatchObject({
      roleId: 'submitter',
      cardId: card.id,
      status: 'pending',
      error: '',
      decidedAt: null,
    });
    daemon.service.board.rebuild();
    const inbox = (await request<Snapshot>('/snapshot?view=workspace')).result;
    expect(inbox.computerApprovals).toContainEqual(approval);
    await expect(
      daemon.service.computer.execute(
        run.id,
        approval.id,
        new AbortController().signal,
        () => {},
        0,
      ),
    ).resolves.toMatchObject({ status: 'pending' });
    await expect(
      daemon.service.computer.execute(
        'different-run',
        approval.id,
        new AbortController().signal,
        () => {},
        0,
      ),
    ).rejects.toThrow('another run');
    expect(
      (await request(`/computer-approvals/${approval.id}/decide`, 'POST', { approved: true }))
        .response.status,
    ).toBe(200);
    await expect(
      daemon.service.agentCall(token, 'computer_execute', { approvalId: approval.id }),
    ).resolves.toMatchObject({ status: 'consumed' });
    expect(driver.perform).toHaveBeenCalledExactlyOnceWith(
      { kind: 'navigate', url: card.url },
      undefined,
    );
    await daemon.service.agentCall(token, 'assess_form', {
      input: {
        fields: fields.map((field) => ({ selector: field.selector })),
        uninspected: ['Questions after the first page'],
      },
    });
    return {
      reply:
        'I inspected the form. Return to the job and confirm its requirements before drafting.',
    };
  });
  const inspection = await request<{ threadId: string }>(
    `/cards/${card.id}/application-form/inspect`,
    'POST',
    { roleId: 'submitter' },
  );
  expect(inspection.response.status).toBe(200);
  const inspected = await waitForSnapshot(request, (snapshot) =>
    snapshot.runs.some(
      (run) => run.threadId === inspection.result.threadId && run.status !== 'running',
    ),
  );
  const inspectionRun = inspected.runs.find((run) => run.threadId === inspection.result.threadId)!;
  expect(inspectionRun.status, inspectionRun.message).toBe('completed');
  const extracted = (
    await request<Run>(`/cards/${card.id}/application-context/extract`, 'POST', {
      roleId: 'writer',
    })
  ).result;
  await finish(request, extracted.id);
  await vi.waitFor(() => expect(daemon.service.controllers.size).toBe(0));
  const loaded = (
    await request<{
      sourceRevision: string;
      context: NonNullable<Card['applicationContext']>;
      form: ExtractedJob['form'];
    }>(`/cards/${card.id}/application-context`)
  ).result;
  expect(loaded.context.form).toEqual(loaded.form);
  expect(loaded.context.form).toMatchObject({
    status: 'inspected',
    fields: [{ type: 'file', required: true, accept: '.pdf,.docx' }, { maxLength: 500 }],
  });
  expect(
    (
      await request(`/cards/${card.id}/application-context/confirm`, 'POST', {
        sourceRevision: loaded.sourceRevision,
        expectedRevision: loaded.context.revision,
        context: { ...brief, form: loaded.form },
      })
    ).response.status,
  ).toBe(200);
  vi.spyOn(adapters.demo, 'run').mockImplementation(async (context) => {
    expect(context.card.applicationContext?.form).toEqual(loaded.form);
    const token = context.mcp.env.PITCHCREW_RUN_TOKEN!;
    const result = await daemon.service.agentCall(token, 'card', {});
    expect(JSON.stringify(result)).toContain('.pdf,.docx');
    expect(JSON.stringify(result)).not.toMatch(
      /RAW-BROWSER-TEXT|entered-value@example.com|#resume/,
    );
    await expect(daemon.service.agentCall(token, 'computer_inspect', {})).rejects.toThrow(
      'isolated application',
    );
    if (context.role.id === 'writer' && !context.userAnswers?.length) {
      await expect(
        daemon.service.agentCall(token, 'ask_user', {
          input: { question: 'Why this team? (Required on the application form.)' },
        }),
      ).rejects.toThrow('exact label of one assessed form question');
      expect(daemon.service.board.list('user_input')).toEqual([]);
      await daemon.service.agentCall(token, 'ask_user', { input: { question: 'Why this team?' } });
      throw new Error('End question turn');
    }
    expect(context.userAnswers).toContainEqual(
      expect.objectContaining({
        question: 'Why this team?',
        answer: 'I enjoy building interfaces with a small team.',
      }),
    );
    if (!context.card.applicationContext!.requirements[0]!.answer) {
      await daemon.service.agentCall(token, 'ask_user', {
        input: { question: 'When could you start?', applicationRequirementId: 'availability' },
      });
      throw new Error('End second question turn');
    }
    expect(context.card.applicationContext!.requirements[0]!.answer).toBe('Two weeks');
    expect(context.userAnswers).toContainEqual(
      expect.objectContaining({
        question: 'When could you start?',
        answer: 'Two weeks',
      }),
    );
    expect(context.userAnswers).toHaveLength(2);
    return context.role.id === 'writer'
      ? {
          role: 'writer',
          packet: {
            resume: 'Built a React interface.',
            coverLetter: 'Built a React interface.',
            formAnswers: 'I enjoy building interfaces with a small team.',
            note: 'Later form sections remain uninspected.',
            claims: [
              {
                claim: 'Built a React interface.',
                quote: 'Built a React interface.',
                source: 'profile.md',
              },
            ],
          },
        }
      : { role: 'reviewer', passed: true, feedback: [], summary: reviewSummary() };
  });
  for (const roleId of ['writer', 'reviewer']) {
    const run = (await request<Run>(`/cards/${card.id}/run`, 'POST', { roleId })).result;
    if (roleId === 'writer') {
      for (const text of ['I enjoy building interfaces with a small team.', 'Two weeks']) {
        const waiting = await waitForSnapshot(request, (snapshot) =>
          snapshot.userInputs!.some(
            (question) =>
              question.status === 'pending' &&
              snapshot.runs.some(
                (entry) => entry.id === question.runId && entry.status === 'waiting',
              ),
          ),
        );
        const question = waiting.userInputs!.find((entry) => entry.status === 'pending')!;
        expect(question.applicationContextRevision).toBe(
          daemon.service.board.get<Card>('card', card.id).applicationContext?.revision,
        );
        if (question.applicationRequirementId) {
          const board = daemon.service.board;
          const assessments = board.get<Card>('card', card.id).formAssessments!;
          const latest = assessments.at(-1)!;
          const refreshed = {
            ...latest,
            id: 'fixture-newer-inspection',
            fields: latest.fields.map((field) => ({
              ...field,
              missingAnswer: 'New inspection note',
            })),
          };
          board.updateCard(
            card.id,
            { formAssessments: [...assessments, refreshed] },
            'submitter',
            'Updated inspection notes',
          );
        }
        expect(
          (await request(`/user-input/${question.id}/answer`, 'POST', { text })).response.status,
        ).toBe(202);
      }
      await waitForSnapshot(request, (snapshot) => {
        expect(snapshot.runs.find((entry) => entry.status === 'failed')?.message).toBeUndefined();
        return snapshot.runs.some(
          (entry) => entry.purpose === 'application-draft' && entry.status === 'completed',
        );
      });
    } else await finish(request, run.id);
    await vi.waitFor(() => expect(daemon.service.controllers.size).toBe(0));
  }
  expect(daemon.service.board.get<Card>('card', card.id).state).toBe('agreed');
  expect(daemon.service.board.list('user_input')).toHaveLength(2);
  expect(chat).toHaveBeenCalledTimes(2);
  expect(driver.perform).toHaveBeenCalledExactlyOnceWith(
    { kind: 'navigate', url: card.url },
    undefined,
  );
});

it('does not grant browser/form permissions or start inspection for missing links and uncertain outcomes', async () => {
  const { daemon, request } = await setup();
  const card = daemon.service.createCard({
    company: 'Fixture',
    title: 'Engineer',
    url: 'https://example.com/apply',
  });
  expect(
    (await request(`/cards/${card.id}/application-form/inspect`, 'POST', { roleId: 'writer' }))
      .response.status,
  ).toBe(400);
  const submitter = daemon.service.board.get<Role>('role', 'submitter');
  expect(submitter.capabilities?.assessForms).toBe(true);
  daemon.service.board.record('card', { ...card, url: '' }, 'user', 'Remove fixture link');
  expect(
    (await request(`/cards/${card.id}/application-form/inspect`, 'POST', { roleId: 'submitter' }))
      .response.status,
  ).toBe(400);
  const snapshot = (await request<Snapshot>('/snapshot')).result;
  expect(snapshot.runs).toEqual([]);
});

it('lets Writer ask a required choice whose options share a label but no choice group, and keeps the answer', async () => {
  const { daemon, request } = await setup();
  const { board } = daemon.service;
  await daemon.service.saveProfile('profile.md', 'Built a React interface.');
  const card = daemon.service.createCard({ company: 'Fictional', title: 'Engineer' });
  const question = 'Can you travel every month?';
  const assessment = formAssessment(card.id);
  const motivation = assessment.fields[1]!;
  assessment.fields.push(
    ...['Yes', 'No'].map((option) => ({
      ...motivation,
      selector: `#travel-${option}`,
      label: question,
      type: 'toggle',
      options: [option],
    })),
  );
  const inspected = board.updateCard(
    card.id,
    { formAssessments: [assessment] },
    'submitter',
    'Inspected',
  );
  daemon.service.moveCard(card.id, 'shortlisted');
  const availability = 'When could you start?';
  saveApplicationContext(
    board,
    card.id,
    jobSourceRevision(card),
    null,
    {
      brief: { companyContext: '', responsibilities: [], qualifications: [], constraints: [] },
      requirements: [
        { id: 'availability', question: availability, required: true, personal: true, answer: '' },
      ],
      flagged: [],
      form: inspectedApplicationForm(inspected),
    },
    true,
  );
  const travelAnswer = expect.objectContaining({ question, answer: 'Yes' });
  let finalAnswers: unknown;
  vi.spyOn(adapters.demo, 'run').mockImplementation(async (context) => {
    const ask = (input: object) =>
      daemon.service.agentCall(context.mcp.env.PITCHCREW_RUN_TOKEN!, 'ask_user', { input });
    if (!context.userAnswers?.length) {
      for (const input of [
        { question, personalApplicationAnswer: true },
        { question: 'Can you travel?' },
      ])
        await expect(ask(input)).rejects.toThrow(
          'exact label of one assessed form question without personalApplicationAnswer',
        );
      await ask({ question });
    } else if (context.userAnswers.length === 1) {
      expect(context.userAnswers).toEqual([travelAnswer]);
      await ask({ question: availability, applicationRequirementId: 'availability' });
    } else finalAnswers = context.userAnswers;
    throw new Error('End fixture turn');
  });
  const started = await request(`/cards/${card.id}/draft`, 'POST', { roleId: 'writer' });
  expect(started.response.status, JSON.stringify(started.result)).toBe(200);
  for (const text of ['Yes', 'Two weeks']) {
    const waiting = await waitForSnapshot(request, (snapshot) =>
      snapshot.userInputs!.some(
        (entry) =>
          entry.status === 'pending' &&
          snapshot.runs.some((run) => run.id === entry.runId && run.status === 'waiting'),
      ),
    );
    const pending = waiting.userInputs!.find((entry) => entry.status === 'pending')!;
    // An employer's label stays bound to the form, so the UI shows it as plain text.
    expect(pending.personalApplicationAnswer).toBeUndefined();
    expect(pending.applicationContextRevision).toBe(
      board.get<Card>('card', card.id).applicationContext!.revision,
    );
    expect(
      (await request(`/user-input/${pending.id}/answer`, 'POST', { text })).response.status,
    ).toBe(202);
  }
  // Answering the requirement changes the brief revision, so the earlier answer must move with it.
  await vi.waitFor(() =>
    expect(finalAnswers).toEqual([
      travelAnswer,
      expect.objectContaining({ question: availability, answer: 'Two weeks' }),
    ]),
  );
  await vi.waitFor(() => expect(daemon.service.controllers.size).toBe(0));
});

it('keeps a repeated label bound to the form when it is the only form question, and still allows other personal facts', async () => {
  const { daemon, request } = await setup();
  await daemon.service.saveProfile('profile.md', 'Built a React interface.');
  const card = daemon.service.createCard({ company: 'Fictional', title: 'Engineer' });
  const question = 'Can you travel every month?';
  const assessment = formAssessment(card.id);
  const [resume, motivation] = assessment.fields;
  assessment.fields = [
    resume!,
    ...['Yes', 'No'].map((option) => ({
      ...motivation!,
      selector: `#travel-${option}`,
      label: question,
      type: 'toggle',
      options: [option],
    })),
  ];
  daemon.service.board.updateCard(
    card.id,
    { formAssessments: [assessment] },
    'submitter',
    'Inspected',
  );
  daemon.service.moveCard(card.id, 'shortlisted');
  await confirmFixtureApplication(request, card.id);
  let checked = false;
  vi.spyOn(adapters.demo, 'run').mockImplementation(async (context) => {
    const ask = (input: object) =>
      daemon.service.agentCall(context.mcp.env.PITCHCREW_RUN_TOKEN!, 'ask_user', { input });
    await expect(ask({ question, personalApplicationAnswer: true })).rejects.toThrow(
      'without personalApplicationAnswer',
    );
    await ask({ question: 'Where are you located?', personalApplicationAnswer: true });
    checked = true;
    throw new Error('End fixture turn');
  });
  const started = await request(`/cards/${card.id}/draft`, 'POST', { roleId: 'writer' });
  expect(started.response.status, JSON.stringify(started.result)).toBe(200);
  await vi.waitFor(() => expect(checked).toBe(true));
  await vi.waitFor(() => expect(daemon.service.controllers.size).toBe(0));
});
