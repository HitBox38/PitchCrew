import { jobSourceRevision, saveApplicationContext } from '@pitchcrew/board';
import { cardInput, type Approval, type Card, type DocumentStylePreview } from '@pitchcrew/core';
import { inspectedFormRequirements } from '@pitchcrew/core/form-requirements';
import { packetExportFileName } from '@pitchcrew/core/packet-files';
import { exportApprovedPacket } from '@pitchcrew/mcp';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { reviewFixturePacket } from '../../board/test/fixtures/application-context.ts';
import { formAssessment } from '../../board/test/fixtures/form.ts';
import { packet } from '../../board/test/fixtures/packet.ts';
import { writeFictionalFamily } from '../../packet/test/fixtures/fictional-font.ts';
import { cleanup, setup } from './helpers/daemon.ts';

afterEach(cleanup);

it('compares the fictional styles, preserves draft preview bytes, and invalidates a changed style', async () => {
  const { daemon, directory, request } = await setup();
  const { board } = daemon.service;
  const card = board.createCard(
    cardInput.parse({ company: 'Fictional Studio', title: 'Engineer' }),
  );
  board.record('card', { ...card, state: 'agreed', packet }, 'reviewer', 'Fictional review');
  reviewFixturePacket(board, card.id);
  const path = `/cards/${card.id}`;
  const preview = async (content: 'sample' | 'draft', style: 'roomy' | 'compact') => {
    const result = await request<DocumentStylePreview>(`${path}/document-preview`, 'POST', {
      content,
      style,
      paper: 'a4',
    });
    expect(result.response.status).toBe(200);
    expect(result.response.headers.get('cache-control')).toBe('no-store');
    expect(result.result.artifacts).toHaveLength(2);
    return result.result;
  };
  const [roomySample, compactSample] = await Promise.all([
    preview('sample', 'roomy'),
    preview('sample', 'compact'),
  ]);
  expect(roomySample.artifacts[0].digest).not.toBe(compactSample.artifacts[0].digest);
  expect(board.get<Card>('card', card.id).documentStyle).toBeUndefined();
  const draft = await preview('draft', 'roomy');
  expect(draft.artifacts[0].digest).not.toBe(roomySample.artifacts[0].digest);
  const save = await request(`${path}/document-style`, 'PUT', { style: 'roomy', paper: 'a4' });
  expect(save.response.status).toBe(200);
  const approval = await request<Approval>(`${path}/approval`, 'POST', { formats: ['pdf'] });
  expect(approval.response.status).toBe(201);
  expect(approval.result.artifacts).toEqual(draft.artifacts);
  await expect(exportApprovedPacket(board, directory, approval.result.id)).rejects.toThrow(
    'unused approval',
  );
  await request(`/approvals/${approval.result.id}/decide`, 'POST', { approved: true });
  const output = await exportApprovedPacket(board, directory, approval.result.id);
  for (const artifact of draft.artifacts) {
    const file = packetExportFileName(packet.resume, artifact.name);
    expect(await readFile(join(output, file))).toEqual(Buffer.from(artifact.bytes, 'base64'));
  }
  await request(`${path}/document-style`, 'PUT', { style: 'compact', paper: 'letter' });
  expect(board.get<Card>('card', card.id)).toMatchObject({
    state: 'agreed',
    documentStyle: { style: 'compact', paper: 'letter' },
  });
  const next = await request<Approval>(`${path}/approval`, 'POST', { formats: ['pdf'] });
  expect(next.response.status).toBe(201);
  expect(next.result.artifacts?.[0].digest).not.toBe(draft.artifacts[0].digest);
  // A style saved without a font already renders the default font, so naming it changes nothing.
  await request(`${path}/document-style`, 'PUT', {
    style: 'compact',
    paper: 'letter',
    font: 'Arial',
  });
  expect(board.get<Card>('card', card.id).state).toBe('awaiting_approval');
  expect(board.get<Approval>('approval', next.result.id).status).not.toBe('rejected');
  await request(`${path}/document-style`, 'PUT', { style: 'roomy', paper: 'a4' });
  expect(board.get<Approval>('approval', next.result.id).status).toBe('rejected');
  expect(board.get<Approval>('approval', approval.result.id).status).toBe('consumed');
}, 45000);

it('lists data folder fonts and previews the sample in one of them', async () => {
  const { daemon, directory, request } = await setup();
  const card = daemon.service.board.createCard(
    cardInput.parse({ company: 'Fictional Studio', title: 'Engineer' }),
  );
  const fonts = join(directory, 'fonts');
  await mkdir(fonts, { recursive: true });
  const preview = async () => {
    const { result } = await request<DocumentStylePreview>(
      `/cards/${card.id}/document-preview`,
      'POST',
      { content: 'sample', style: 'compact', paper: 'letter', font: 'Fictionals Sans' },
    );
    const findings = result.reports.flatMap((report) => report.findings);
    return { fonts: result.fonts, fontFindings: findings.filter((f) => f.check === 'font') };
  };
  await writeFictionalFamily(fonts, ['regular', 'bold']);
  const partial = await preview();
  expect(partial.fonts).toEqual([]);
  expect(partial.fontFindings).not.toEqual([]);
  // Copying the other two styles within the cache window shows the font straight away.
  await writeFictionalFamily(fonts, ['italic', 'boldItalic']);
  expect(await preview()).toEqual({ fonts: ['Fictionals Sans'], fontFindings: [] });
}, 60000);

it('uses confirmed employer paper and keeps an oversized required PDF out of approval', async () => {
  const { daemon, request } = await setup();
  const { board } = daemon.service;
  const card = board.createCard(
    cardInput.parse({ company: 'Fictional Studio', title: 'Engineer' }),
  );
  saveApplicationContext(
    board,
    card.id,
    jobSourceRevision(card),
    null,
    {
      brief: {
        companyContext: '',
        responsibilities: [],
        qualifications: [],
        constraints: ['Submit a one-page résumé as a PDF on A4 paper.'],
      },
      requirements: [],
      flagged: [],
    },
    true,
  );
  board.record(
    'card',
    {
      ...board.get<Card>('card', card.id),
      state: 'agreed',
      packet: {
        ...packet,
        resume: `${packet.resume}\n\n${'- A full line of supported fictional project experience.\n'.repeat(120)}`,
      },
    },
    'reviewer',
    'Fictional review',
  );
  reviewFixturePacket(board, card.id);
  const path = `/cards/${card.id}`;
  const draft = await request<DocumentStylePreview>(`${path}/document-preview`, 'POST', {
    content: 'draft',
    style: 'compact',
    paper: 'letter',
  });
  expect(draft.response.status).toBe(200);
  expect(draft.result).toMatchObject({
    pdf: { paper: 'a4' },
    requiredPaper: 'a4',
    wordAccepted: false,
  });
  expect(draft.result.reports).toContainEqual(
    expect.objectContaining({ name: 'resume.pdf', status: 'blocked' }),
  );
  await request(`${path}/document-style`, 'PUT', { style: 'compact' });
  const approval = await request(`${path}/approval`, 'POST', { formats: ['pdf'] });
  expect(approval.response.ok).toBe(false);
  expect(approval.result).toMatchObject({ error: expect.stringContaining('one-page resume') });
  expect(board.get<Card>('card', card.id).state).toBe('agreed');
});

it.each([
  {
    constraint: 'Submit a one-page résumé as a PDF on A4 paper.',
    formats: ['docx'],
    message: 'The employer requires a PDF',
    styled: false,
    long: false,
  },
  {
    constraint: 'Submit your résumé as a PDF only.',
    formats: ['pdf', 'docx'],
    message: 'The employer does not accept Word',
    styled: true,
    long: false,
  },
  {
    constraint: 'Your résumé must be one page.',
    formats: ['docx'],
    message: 'The employer requires a one-page resume',
    styled: true,
    long: true,
  },
])(
  'blocks $formats approval for $constraint',
  async ({ constraint, formats, message, styled, long }) => {
    const { daemon, request } = await setup();
    const { board } = daemon.service;
    const card = board.createCard(
      cardInput.parse({ company: 'Fictional Studio', title: 'Engineer' }),
    );
    saveApplicationContext(
      board,
      card.id,
      jobSourceRevision(card),
      null,
      {
        brief: {
          companyContext: '',
          responsibilities: [],
          qualifications: [],
          constraints: [constraint],
        },
        requirements: [],
        flagged: [],
      },
      true,
    );
    board.record(
      'card',
      {
        ...board.get<Card>('card', card.id),
        state: 'agreed',
        packet: long
          ? {
              ...packet,
              resume: `${packet.resume}\n\n${'- Supported fictional work experience.\n'.repeat(120)}`,
            }
          : packet,
      },
      'reviewer',
      'Fictional review',
    );
    reviewFixturePacket(board, card.id);
    const path = `/cards/${card.id}`;
    if (styled) {
      const save = await request(`${path}/document-style`, 'PUT', { style: 'compact' });
      expect(save.response.status).toBe(200);
    }
    const approval = await request(`${path}/approval`, 'POST', { formats });
    expect(approval.response.status).toBe(400);
    expect(approval.result).toMatchObject({ error: expect.stringContaining(message) });
    expect(board.get<Card>('card', card.id).state).toBe('agreed');
  },
);

it('permits Word for a separate upload that accepts it when a PDF is required', async () => {
  const { daemon, request } = await setup();
  const { board } = daemon.service;
  const card = board.createCard(
    cardInput.parse({ company: 'Fictional Studio', title: 'Engineer' }),
  );
  const assessment = formAssessment(card.id);
  const resume = { ...assessment.fields[0]!, accept: '.pdf' };
  assessment.fields = [
    resume,
    { ...resume, label: 'Cover letter', selector: '#letter', accept: '.pdf,.docx' },
  ];
  board.updateCard(card.id, { formAssessments: [assessment] }, 'user', 'Inspected uploads');
  saveApplicationContext(
    board,
    card.id,
    jobSourceRevision(card),
    null,
    {
      brief: { companyContext: '', responsibilities: [], qualifications: [], constraints: [] },
      requirements: [],
      flagged: [],
      form: inspectedFormRequirements(assessment),
    },
    true,
  );
  board.updateCard(card.id, { packet }, 'writer', 'Fictional draft');
  board.record(
    'card',
    { ...board.get<Card>('card', card.id), state: 'agreed' },
    'reviewer',
    'Ready',
  );
  reviewFixturePacket(board, card.id);
  const approval = await request<Approval>(`/cards/${card.id}/approval`, 'POST', {
    formats: ['pdf', 'docx'],
  });
  expect(approval.response.status).toBe(201);
  expect(approval.result.artifacts?.map((artifact) => artifact.name)).toEqual([
    'resume.pdf',
    'cover_letter.pdf',
    'cover_letter.docx',
  ]);
});

it('offers an employer-accepted Word file when the styled PDF cannot render its script', async () => {
  const { daemon, request } = await setup();
  const { board } = daemon.service;
  const card = board.createCard(
    cardInput.parse({ company: 'Fictional Studio', title: 'Engineer' }),
  );
  saveApplicationContext(
    board,
    card.id,
    jobSourceRevision(card),
    null,
    {
      brief: {
        companyContext: '',
        responsibilities: [],
        qualifications: [],
        constraints: ['Submit your résumé in PDF or Word format, on A4 paper.'],
      },
      requirements: [],
      flagged: [],
    },
    true,
  );
  board.record(
    'card',
    {
      ...board.get<Card>('card', card.id),
      state: 'agreed',
      packet: { ...packet, resume: '# ليلى حداد\n\nخبرة في البرمجة' },
    },
    'reviewer',
    'Fictional review',
  );
  reviewFixturePacket(board, card.id);
  const path = `/cards/${card.id}`;
  const draft = await request<DocumentStylePreview>(`${path}/document-preview`, 'POST', {
    content: 'draft',
    style: 'roomy',
  });
  expect(draft.response.status).toBe(200);
  expect(draft.result.wordAccepted).toBe(true);
  expect(draft.result.reports).toContainEqual(
    expect.objectContaining({ name: 'resume.pdf', status: 'blocked' }),
  );
  await request(`${path}/document-style`, 'PUT', { style: 'roomy' });
  expect((await request(`${path}/approval`, 'POST', { formats: ['pdf'] })).response.ok).toBe(false);
  const word = await request<Approval>(`${path}/approval`, 'POST', { formats: ['docx'] });
  expect(word.response.status).toBe(201);
  expect(word.result.artifacts?.map((item) => [item.name, item.verification?.status])).toEqual([
    ['resume.docx', 'verified'],
    ['cover_letter.docx', 'verified'],
  ]);
});
