import { browserModeLabels, browserModeOrder, cardInput, type RunContext } from '@pitchcrew/core';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import {
  chatCli,
  chatPromptFor,
  parseResult,
  promptFor,
  requireCliVersion,
  runCli,
} from '../src/process.ts';

const context: RunContext = {
  card: {
    ...cardInput.parse({ company: 'Example', title: 'Engineer' }),
    id: 'fixture',
    state: 'lead',
    fit: null,
    owner: null,
    packet: null,
    feedback: [],
    createdAt: '',
    updatedAt: '',
    sample: true,
  },
  role: {
    id: 'scout',
    name: 'Scout',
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
};
it('tells Submitter to use the current job approval and wait through the browser tool', () => {
  const prompt = chatPromptFor({
    ...context,
    role: { ...context.role, id: 'submitter' },
    messages: [],
  });
  expect(prompt).toContain('Pass its id to pitchcrew_export_packet as approvalId.');
  expect(prompt).toContain(
    'If the browser tool returns pending, keep the turn alive and wait through that tool.',
  );
});
it('tells Writer to preserve the full rewrite scope when queuing a correction fails', () => {
  const prompt = chatPromptFor({
    ...context,
    role: { ...context.role, id: 'writer' },
    messages: [],
  });
  expect(prompt).toContain(
    'Retry only if you can fix the error and preserve the full rewrite scope.',
  );
  expect(prompt).toContain(
    'tell the user the full rewrite was not queued and explain what blocked it',
  );
  expect(prompt).toContain('do not queue a fragment correction as a fallback.');
});
it('tells Scout to report consumed relays without parking the queue for a re-paste', () => {
  const prompt = chatPromptFor({ ...context, messages: [] });
  expect(prompt).toContain('Never ask the user to paste a relayed rewrite brief again');
  expect(prompt).toContain('Report the blocker in your reply without calling pitchcrew_ask_user');
});
it('normalizes a headless JSONL subprocess without using a provider account', async () => {
  const result = await runCli(
    process.execPath,
    [fileURLToPath(new URL('./fixtures/fake-cli.ts', import.meta.url))],
    context,
    'test',
    (event) => (typeof event.result === 'string' ? event.result : null),
  );
  expect(result).toEqual({ role: 'scout', fit: 87, reasons: ['Fixture result'] });
});
it('rejects a role-mismatched structured response', () => {
  expect(() => parseResult('{"role":"reviewer","passed":true,"feedback":[]}', context)).toThrow(
    'wrong role',
  );
});
it('requests specific activity descriptions and preserves bounded one-line runtime summaries', () => {
  for (const purpose of [undefined, 'fit', 'application-draft', 'application-review'] as const) {
    const prompt = promptFor({ ...context, purpose });
    expect(prompt).toContain('Include changeSummary in every workflow result');
    expect(prompt).toContain('"changeSummary":');
  }
  expect(
    parseResult(
      JSON.stringify({
        role: 'scout',
        fit: 87,
        reasons: [],
        changeSummary: 'Compared the role.\n Updated fit.',
      }),
      context,
    ),
  ).toMatchObject({ changeSummary: 'Compared the role. Updated fit.' });
  for (const changeSummary of ['', '  \n ', 'x'.repeat(301)])
    expect(() =>
      parseResult(JSON.stringify({ role: 'scout', fit: 87, reasons: [], changeSummary }), context),
    ).toThrow();
});
it('requires technical blocker reporting across chat and isolated work while extraction stays tools-free', () => {
  const prompts = [
    chatPromptFor({ ...context, card: null, messages: [] }),
    ...(
      [undefined, 'fit', 'application-draft', 'application-review', 'packet-evaluation'] as const
    ).map((purpose) => promptFor({ ...context, purpose })),
  ];
  for (const prompt of prompts) {
    expect(prompt).toContain('call pitchcrew_report_technical_problem once');
    expect(prompt).toContain('before asking the user for help or ending the turn');
    expect(prompt).toContain('Expected approval waits');
    expect(prompt).toContain('never error messages');
    expect(prompt).toContain('always include summary, expected and actual behavior');
    expect(prompt).toContain('kind bug or missing_capability');
    expect(prompt).toContain(
      'Do not investigate or ask the user questions just to complete a report',
    );
    expect(prompt).toContain('If reporting itself fails');
  }
  expect(
    chatPromptFor({ ...context, purpose: 'source-extraction', card: null, messages: [] }),
  ).not.toContain('pitchcrew_report_technical_problem');
});
it('requires a recognizable runtime version with the scoped-tool capabilities', () => {
  const health = { id: 'pi' as const, available: true, version: 'pi v1.0.0', detail: 'Installed.' };
  expect(requireCliVersion(health, [1, 0, 0], 'pi')).toBe(health);
  expect(requireCliVersion({ ...health, version: '0.99.0' }, [1, 0, 0], 'pi').available).toBe(
    false,
  );
  expect(requireCliVersion({ ...health, version: 'unrecognized' }, [1, 0, 0], 'pi').available).toBe(
    false,
  );
  expect(requireCliVersion({ ...health, version: '18.4.8' }, [18, 4, 9], 'omp').available).toBe(
    false,
  );
  expect(requireCliVersion({ ...health, version: '18.5.0' }, [18, 4, 9], 'omp').available).toBe(
    true,
  );
  expect(
    requireCliVersion({ ...health, version: 'grok 1.0.44' }, [1, 0, 45], 'grok').available,
  ).toBe(false);
  const missing = { ...health, available: false };
  expect(requireCliVersion(missing, [1, 0, 0], 'pi')).toBe(missing);
});

it('normalizes a chat subprocess without a card or a provider account', async () => {
  const result = await chatCli(
    process.execPath,
    [fileURLToPath(new URL('./fixtures/fake-cli.ts', import.meta.url)), '--chat'],
    { ...context, card: null, messages: [], request: 'Say hello.' },
    (event) => (typeof event.result === 'string' ? event.result : null),
  );
  expect(result).toEqual({ reply: 'Fixture conversational response.' });
});

it('streams decoded reply text before the real subprocess finishes, including split UTF-8 and escapes', async () => {
  const onReply = vi.fn();
  let completed = false;
  const result = chatCli(
    process.execPath,
    [fileURLToPath(new URL('./fixtures/streaming-cli.ts', import.meta.url))],
    {
      ...context,
      role: { ...context.role, runtime: 'claude-code' },
      card: null,
      messages: [],
      onReply,
    },
    (event) => (typeof event.result === 'string' ? event.result : null),
  ).then((reply) => {
    completed = true;
    return reply;
  });
  await vi.waitFor(() => expect(onReply).toHaveBeenCalledWith('Hello'));
  expect(completed).toBe(false);
  expect(await result).toEqual({ reply: 'Hello café\n"quoted" 🚀' });
  expect(onReply.mock.calls.map(([text]) => text)).toEqual(['Hello', 'Hello café\n"quoted" 🚀']);
});

it('does not pass connector OAuth configuration to provider subprocesses', async () => {
  vi.stubEnv('PITCHCREW_GOOGLE_CLIENT_SECRET', 'fixture-secret');
  try {
    const result = await runCli(
      process.execPath,
      [fileURLToPath(new URL('./fixtures/fake-cli.ts', import.meta.url)), '--check-env'],
      context,
      'test',
      (event) => (typeof event.result === 'string' ? event.result : null),
    );
    expect(result).toMatchObject({ reasons: ['absent'] });
  } finally {
    vi.unstubAllEnvs();
  }
});

it('includes managed skills in both workflow and chat prompts without granting capabilities', () => {
  const skills = [
    {
      id: 'fixture-skill',
      name: 'Evidence checklist',
      description: 'Use when reviewing claims.',
      content: 'Compare every claim with an exact source quotation.',
      scope: 'all' as const,
      roleIds: [],
      createdAt: '',
      updatedAt: '',
      deletedAt: null,
    },
  ];
  const workflow = promptFor({ ...context, skills });
  const chat = chatPromptFor({ ...context, skills, card: null, messages: [] });
  expect(chat).toContain('open and read it in the in-app browser if computerUse is enabled');
  expect(chat).toContain('browserDigest from that inspection');
  expect(chat).toContain('try the browser before asking for pasted text');
  for (const prompt of [workflow, chat]) {
    expect(prompt).toContain(context.role.instructions);
    expect(prompt).toContain(skills[0].name);
    expect(prompt).toContain(skills[0].description);
    expect(prompt).toContain(skills[0].content);
    expect(prompt).toContain('do not grant tools');
    expect(prompt).toContain('request each exact browser interaction');
    expect(prompt).toContain('pitchcrew_computer_execute');
    expect(prompt).toContain('pitchcrew_propose_skill');
    expect(prompt).toContain('pitchcrew_notify_user');
    expect(prompt).toContain('pitchcrew_list_routines');
    expect(prompt).toContain('pitchcrew_save_routine');
    expect(prompt).toContain('pitchcrew_delete_routine');
    expect(prompt).toContain('Notifications never authorize actions');
    expect(prompt).toContain('skills.sh');
  }
  expect(promptFor(context)).not.toContain('Assigned skills');
});

it('tells every run that Full access automatically approves browser actions including submission', () => {
  for (const prompt of [
    promptFor(context),
    chatPromptFor({ ...context, card: null, messages: [] }),
  ]) {
    for (const mode of browserModeOrder)
      expect(prompt).toMatch(new RegExp(`\\b${browserModeLabels[mode]}\\b`));
    expect(prompt).toContain(
      'Full access automatically approves every valid browser action, including sending and submitting',
    );
    expect(prompt).toContain('The other modes ask before an action marked purpose submission');
    expect(prompt).toContain('Detecting unmarked sending is best effort');
    expect(prompt).toContain("Only send, post or submit as part of the user's request");
    expect(prompt).toContain('purpose submission and the exact exportApprovalId');
    expect(prompt).not.toMatch(/submissions always require|always requires exact-action/i);
    expect(prompt).toContain('never say the user approved an action the server allowed');
    expect(prompt).toContain(
      'runs started by messages from external apps and their follow-ups stay Supervised',
    );
    expect(prompt).not.toMatch(/buttons, keys, dialogs/i);
  }
});

it('gives Writer and Reviewer workflow runs a summary of the user packet rules', () => {
  const packetRules = {
    version: 1 as const,
    rules: [
      {
        id: 'team-size',
        kind: 'pattern' as const,
        severity: 'error' as const,
        documents: ['resume' as const],
        pattern: 'Led (\\d+) developers',
        flags: '',
        equals: '3',
      },
    ],
  };
  for (const id of ['writer', 'reviewer'] as const) {
    const prompt = promptFor({ ...context, role: { ...context.role, id }, packetRules });
    expect(prompt).toContain('team-size (error) Resume: every match of /Led (\\d+) developers/');
    expect(prompt).toContain('pitchcrew_lint_packet');
    expect(prompt).not.toContain('resume-length');
  }
  const defaults = promptFor({ ...context, role: { ...context.role, id: 'writer' } });
  expect(defaults).toContain('resume-length (error) Resume: at most 650 words.');
  expect(promptFor({ ...context, packetRules })).not.toContain('Packet rules');
  expect(chatPromptFor({ ...context, card: null, messages: [] })).toContain(
    'pitchcrew_get_packet_rules',
  );
});
it('gives Writer and Reviewer writing-quality guidance only in isolated drafting and review', () => {
  const writer = promptFor({ ...context, purpose: 'application-draft' });
  expect(writer).toContain('replace interchangeable company praise, stock enthusiasm');
  expect(writer).toContain(
    'a required personal answer without a confirmed user answer is a user question',
  );
  expect(writer).toContain('an optional one is omitted and noted in the packet note');
  expect(writer).toContain('name the passage it reworded');
  expect(writer).not.toContain('belongs in suggestions');
  const reviewer = promptFor({ ...context, purpose: 'application-review' });
  expect(reviewer).toContain('belongs in suggestions, never in feedback');
  expect(reviewer).toContain('Never request invented motivations or experiences');
  expect(reviewer).toContain(
    'never claim an AI-detector result, an ATS parse or an employer decision',
  );
  expect(reviewer).not.toContain('name the passage it reworded');
  for (const prompt of [
    promptFor({ ...context, purpose: 'fit' }),
    promptFor({ ...context, purpose: 'packet-evaluation' }),
    promptFor({
      ...context,
      purpose: 'application-review',
      deepReview: { id: 'review', subagent: { perspective: 'relevance' } } as never,
    }),
  ])
    expect(prompt).not.toContain('Writing quality:');
});

it('asks fit clarifications without application answer binding or drafting instructions', () => {
  const prompt = promptFor({ ...context, purpose: 'fit' });
  expect(prompt).toContain('pitchcrew_ask_user');
  expect(prompt).toContain('without applicationRequirementId');
  expect(prompt).toContain('saved question and answer');
  expect(prompt).not.toContain('and its applicationRequirementId');
  expect(prompt).not.toContain('Prefer the confirmed applicationRequirementId');
  expect(prompt).not.toContain('explain them in the packet note');
  for (const purpose of ['application-draft', 'application-review'] as const) {
    const application = promptFor({ ...context, purpose });
    expect(application).toContain('and its applicationRequirementId');
    expect(application).toContain('exact unique field label');
  }
  const evaluation = promptFor({ ...context, purpose: 'packet-evaluation' });
  expect(evaluation).toContain('Report missing personal answers as limitations');
  expect(evaluation).not.toContain('Prefer the confirmed applicationRequirementId');
  for (const assessment of [prompt, evaluation])
    expect(assessment).toContain(
      'Inspecting or confirming requirements never authorizes filling, uploading or submission.',
    );
});

it('credits packet application answers when the confirmed brief lists no form questions', () => {
  const prompt = promptFor({
    ...context,
    purpose: 'application-review',
    role: { ...context.role, id: 'reviewer', name: 'Reviewer' },
    card: {
      ...context.card,
      state: 'in_review',
      packet: {
        resume: 'Built a React interface.',
        coverLetter: '',
        formAnswers: 'Current location: Ramat Gan, Israel.\nUS work authorization: No.',
        note: '',
        claims: [],
      },
      applicationContext: {
        brief: {
          companyContext: '',
          responsibilities: [],
          qualifications: [],
          constraints: ['State current location.', 'Disclose US work authorization.'],
        },
        requirements: [],
        flagged: [],
        form: { status: 'manual' },
        sourceRevision: 'source',
        revision: 'confirmed',
        visibility: 'unknown',
        provenance: 'user',
        createdAt: '',
      },
    },
  });
  expect(prompt).toContain('even when the confirmed brief lists no form questions');
  expect(prompt).toContain('Ramat Gan, Israel');
  expect(prompt).toContain('US work authorization: No.');
  expect(prompt).toContain(
    'use personalApplicationAnswer: true only to ask for a missing personal fact',
  );
});
