import { cardInput, runResultSchema, type Packet, type RunContext } from '@pitchcrew/core';
import { failureCategory } from '@pitchcrew/core/operational-logs';
import { originalReviewPerspectives } from '@pitchcrew/core/deep-review-labels';
import { describe, expect, it, vi } from 'vitest';
import { parseWorkflowResult, promptFor, withChat } from '../src/process.ts';
import { resultCorrection } from '../src/process/results.ts';

const packet: Packet = {
  resume: 'Fictional resume',
  coverLetter: 'Fictional cover letter',
  formAnswers: '',
  note: '',
  claims: [
    { claim: 'Built café interfaces.', source: 'profile.md', quote: 'Built café interfaces.' },
  ],
};
const context = (roleId: string, fields: Partial<RunContext['card']> = {}): RunContext => ({
  card: {
    ...cardInput.parse({ company: 'Example', title: 'Engineer' }),
    id: 'fixture',
    state: 'shortlisted',
    fit: null,
    owner: null,
    packet: null,
    feedback: [],
    createdAt: '',
    updatedAt: '',
    sample: true,
    ...fields,
  },
  role: {
    id: roleId,
    name: roleId,
    description: 'Fixture',
    runtime: 'demo',
    model: '',
    enabled: true,
    instructions: 'Fixture',
  },
  profile: [],
  directory: process.cwd(),
  mcp: { command: '', args: [], env: {} },
  signal: new AbortController().signal,
  onMessage: () => {},
});
/** The single JSON example a workflow prompt tells the runtime to return. */
const example = (prompt: string) => {
  const marker = /Return ONLY JSON(?: in this form)?: /.exec(prompt);
  expect(marker).not.toBeNull();
  const start = marker!.index + marker![0].length;
  return JSON.parse(prompt.slice(start, prompt.indexOf('\n', start))) as Record<string, unknown>;
};
const failure = (text: string, run: RunContext) => {
  try {
    parseWorkflowResult(text, run);
  } catch (error) {
    return error as Error & { code?: string; resultProblem?: string; fields?: string[] };
  }
  throw new Error('Expected the result to be rejected.');
};

describe('workflow prompt result examples', () => {
  const firstDraft = context('writer');
  const revision = context('writer', { state: 'changes_requested', packet });
  const variants = {
    'writer first draft': promptFor(firstDraft),
    'writer revision': promptFor(revision),
    'isolated first draft': promptFor({ ...firstDraft, purpose: 'application-draft' }),
    'isolated revision': promptFor({ ...revision, purpose: 'application-draft' }),
    reviewer: promptFor(context('reviewer', { packet })),
    'isolated review': promptFor({
      ...context('reviewer', { packet }),
      purpose: 'application-review',
    }),
    scout: promptFor(context('scout')),
    'isolated fit': promptFor({ ...context('scout'), purpose: 'fit' }),
    'packet evaluation': promptFor({
      ...context('scout', { packet }),
      purpose: 'packet-evaluation',
    }),
  };

  it.each(Object.entries(variants))(
    '%s: a literally copied example passes the schema',
    (_, prompt) => {
      expect(prompt).not.toContain('"changes":[]');
      expect(runResultSchema.safeParse(example(prompt)).success).toBe(true);
    },
  );

  it('first drafts omit changes and revisions supply a non-empty change note', () => {
    for (const prompt of [variants['writer first draft'], variants['isolated first draft']]) {
      expect(example(prompt)).not.toHaveProperty('changes');
      expect(prompt).toContain('This run writes the first draft');
      expect(prompt).toContain('omit the changes field entirely');
      expect(prompt).not.toContain('This run revises the existing packet');
    }
    for (const prompt of [variants['writer revision'], variants['isolated revision']]) {
      const changes = example(prompt).changes as string[];
      expect(changes.length).toBeGreaterThan(0);
      expect(changes.every((note) => note.trim().length > 0)).toBe(true);
      expect(prompt).toContain('This run revises the existing packet');
      expect(prompt).toContain('Do not reapply suggestions that are not in the saved feedback');
      expect(prompt).not.toContain('This run writes the first draft');
    }
  });

  it('treats a packet drafted for an older brief revision as a first draft in isolated runs', () => {
    const stale = context('writer', {
      packet,
      packetContextRevision: 'old',
      applicationContext: { revision: 'new', requirements: [] } as never,
    });
    expect(example(promptFor({ ...stale, purpose: 'application-draft' }))).not.toHaveProperty(
      'changes',
    );
  });

  it.each([undefined, 'readability'] as const)(
    'deep review includes the required perspective set (%s)',
    (perspective) => {
      const run: RunContext = {
        ...context('reviewer', { packet }),
        purpose: 'application-review',
        deepReview: {
          id: 'review-fixture',
          stage: 'review',
          secondOpinions: false,
          requestedPerspectives: [],
          maxConcurrentSubagents: 0,
          alternatives: [],
          ...(perspective ? { subagent: { perspective, focus: 'Readability' } } : {}),
        },
      };
      const result = example(promptFor(run));
      expect(runResultSchema.safeParse(result).success).toBe(true);
      const assessment = result.assessment as { perspectives: { perspective: string }[] };
      expect(assessment.perspectives.map((item) => item.perspective)).toEqual(
        perspective ? [perspective] : [...originalReviewPerspectives],
      );
    },
  );
});

describe('workflow result diagnostics', () => {
  const writer = context('writer');
  const privateText = 'private provider output /Users/fixture/profile.md phx_fixture';

  it('accepts valid results, including fenced JSON and first drafts without changes', () => {
    expect(parseWorkflowResult(JSON.stringify({ role: 'writer', packet }), writer)).toMatchObject({
      role: 'writer',
    });
    const fenced = `\`\`\`json\n${JSON.stringify({ role: 'writer', packet, changes: ['Fixed a claim.'] })}\n\`\`\``;
    expect(parseWorkflowResult(fenced, writer)).toMatchObject({ changes: ['Fixed a claim.'] });
  });

  it('accepts an omitted or null note as an empty note and allows long handoff notes', () => {
    const { note: _omitted, ...withoutNote } = packet;
    for (const candidate of [withoutNote, { ...packet, note: null }]) {
      const result = parseWorkflowResult(
        JSON.stringify({ role: 'writer', packet: candidate }),
        writer,
      );
      expect(result).toMatchObject({ role: 'writer', packet: { note: '' } });
    }
    const long = { ...packet, note: 'Fictional limitation. '.repeat(400) };
    expect(long.note.length).toBeGreaterThan(5000);
    expect(
      parseWorkflowResult(JSON.stringify({ role: 'writer', packet: long }), writer),
    ).toMatchObject({ packet: { note: long.note } });
  });

  it.each([
    [{ ...packet, note: 'x'.repeat(12001) }, 'packet.note (too long)'],
    [{ ...packet, note: ['Fictional bullet'] }, 'packet.note (wrong type)'],
    [{ ...packet, resume: undefined }, 'packet.resume (missing)'],
    [{ ...packet, coverLetter: '' }, 'packet.coverLetter (empty)'],
  ])('says why a field was rejected without echoing it (%#)', (candidate, wording) => {
    const error = failure(JSON.stringify({ role: 'writer', packet: candidate }), writer);
    expect(error).toMatchObject({ resultProblem: 'schema', fields: [wording.split(' ')[0]] });
    expect(error.message).toContain(`its writer result had invalid or missing fields: ${wording}`);
    expect(error.message).not.toMatch(/xxxx|Fictional/);
  });

  it.each([
    ['', 'missing', 'finished without a final answer'],
    [privateText, 'invalid_json', 'final answer was not valid JSON'],
    ['[]', 'schema', 'did not match the expected shape'],
    [
      JSON.stringify({ role: 'scout', fit: 'private', reasons: [] }),
      'wrong_role',
      'not a writer result',
    ],
  ])('classifies %j as %s without echoing it', (text, problem, wording) => {
    const error = failure(text, writer);
    expect(error.message).toContain('The runtime did not return a valid structured result');
    expect(error.message).toContain(wording);
    expect(error).toMatchObject({
      code: 'PITCHCREW_RUNTIME_RESULT_INVALID',
      resultProblem: problem,
    });
    expect(failureCategory(error)).toBe('validation');
    expect(error.message).not.toMatch(/private|Users|profile\.md|phx|sign-in|model/i);
  });

  it('drops array indexes, invented keys and validator text from field names', () => {
    const error = failure(
      JSON.stringify({
        role: 'writer',
        packet: {
          ...packet,
          resume: '',
          claims: [{ claim: 'private claim', source: '', quote: 'x' }],
        },
        privateInventedKey: privateText,
      }),
      writer,
    );
    expect(error.fields).toEqual(['packet.resume', 'packet.claims.source']);
    expect(error.message).not.toMatch(/private|Users|phx|\[0\]|Too small|String must/i);
  });

  it('caps field names and reports a shape mismatch when no known field applies', () => {
    const many = failure(
      JSON.stringify({
        role: 'reviewer',
        passed: 'x',
        feedback: 'x',
        suggestions: 'x',
        summary: 'x',
        changeSummary: '',
      }),
      context('reviewer'),
    );
    expect(many.fields).toHaveLength(4);
    const missing = failure(JSON.stringify({ role: 'writer' }), writer);
    expect(missing.fields).toEqual(['packet']);
    const unknown = failure(JSON.stringify({ role: 'private-role' }), writer);
    expect(unknown).toMatchObject({ resultProblem: 'schema', fields: ['role'] });
    expect(unknown.message).not.toContain('private-role');
  });
});

describe('final answer extraction and retry', () => {
  const reviewer = context('reviewer', { packet });
  const review = {
    role: 'reviewer',
    changeSummary: 'Checked the packet.',
    passed: true,
    feedback: [],
  };
  const json = JSON.stringify(review);

  it.each([
    ['already-valid JSON', json],
    [
      'prose + fenced json block',
      `I checked every claim against the profile.\n\n\`\`\`json\n${json}\n\`\`\``,
    ],
    ['prose + bare trailing JSON object', `Looks good overall {mostly}. Final answer:\n${json}`],
    ['an uppercase JSON fence', `Done.\n\`\`\`JSON\n${json}\n\`\`\`\nThanks {again}.`],
    ['a jsonc fence', `Done.\n\`\`\`jsonc\n${json}\n\`\`\``],
  ])('reads %s', (_name, text) => {
    expect(parseWorkflowResult(text, reviewer)).toMatchObject(review);
  });

  const adapter = (answers: string[]) => {
    const launch = vi.fn(async (_context: unknown, _prompt: string) => answers.shift() ?? '');
    const runtime = withChat({
      id: 'opencode',
      models: [],
      detect: async () => ({ id: 'opencode', available: true, version: 'fixture', detail: '' }),
      launch,
    });
    return { runtime, launch };
  };

  it('retries an unparseable answer exactly once with a corrective nudge, then fails', async () => {
    const { runtime, launch } = adapter(['Not JSON at all.', 'Still prose.', json]);
    await expect(runtime.run(reviewer)).rejects.toMatchObject({
      code: 'PITCHCREW_RUNTIME_RESULT_INVALID',
      resultProblem: 'invalid_json',
    });
    expect(launch).toHaveBeenCalledTimes(2);
    expect(launch.mock.calls[0]![1]).not.toContain(resultCorrection);
    expect(launch.mock.calls[1]![1]).toBe(`${launch.mock.calls[0]![1]}\n${resultCorrection}`);
  });

  it('accepts the corrected answer from the retry', async () => {
    const { runtime, launch } = adapter(['Not JSON at all.', json]);
    await expect(runtime.run(reviewer)).resolves.toMatchObject(review);
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it('does not retry when the run deadline is nearly spent', async () => {
    const { runtime, launch } = adapter(['Not JSON at all.', json]);
    const deadline = { expiresAt: Date.now() + 5_000 };
    await expect(runtime.run({ ...reviewer, deadline })).rejects.toMatchObject({
      resultProblem: 'invalid_json',
    });
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('does not retry a cancelled run', async () => {
    const controller = new AbortController();
    controller.abort();
    const { runtime, launch } = adapter(['Not JSON at all.', json]);
    await expect(runtime.run({ ...reviewer, signal: controller.signal })).rejects.toMatchObject({
      resultProblem: 'invalid_json',
    });
    expect(launch).toHaveBeenCalledTimes(1);
  });
});
