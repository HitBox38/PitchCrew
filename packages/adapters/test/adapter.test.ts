import { cardInput, defaultCapabilities, type RunContext } from '@pitchcrew/core';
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

it.each([
  { computerUse: true, manageWorkflow: true, attached: false, visible: true },
  { computerUse: true, manageWorkflow: false, attached: true, visible: true },
  { computerUse: true, manageWorkflow: false, attached: false, visible: false },
  { computerUse: false, manageWorkflow: true, attached: true, visible: false },
])('scopes posting-check guidance to the chat permissions %j', (fixture) => {
  const role = {
    ...context.role,
    capabilities: {
      ...defaultCapabilities,
      computerUse: fixture.computerUse,
      manageWorkflow: fixture.manageWorkflow,
    },
  };
  const prompt = chatPromptFor({
    ...context,
    role,
    card: fixture.attached ? context.card : null,
    messages: [],
  });
  expect(prompt.includes('pitchcrew_check_job_postings')).toBe(fixture.visible);
});

it('keeps large profiles out of chat and workflow prompts and points to scoped reads', () => {
  const profile = [{ name: 'facts.md', content: 'Evidence'.repeat(24000) }];
  const turn = { ...context, profile, request: 'Current turn sentinel' };
  for (const prompt of [
    chatPromptFor({ ...turn, messages: [] }),
    promptFor(turn),
    promptFor({ ...turn, purpose: 'application-review' }),
  ]) {
    expect(Buffer.byteLength(prompt)).toBeLessThan(48000);
    expect(prompt).toContain('pitchcrew_read_profile');
    expect(prompt).toContain('facts.md');
    expect(prompt).toContain('Current turn sentinel');
  }
  expect(promptFor({ ...turn, purpose: 'source-extraction' })).not.toContain('facts.md');
  expect(
    promptFor({ ...context, profile: [{ name: 'short.md', content: 'Inline evidence' }] }),
  ).toContain('Inline evidence');
});

it('bounds confirmed form evidence in isolated review while keeping the card scoped', () => {
  const card: RunContext['card'] = {
    ...context.card,
    description: 'Untrusted raw posting',
    applicationContext: {
      brief: { companyContext: '', qualifications: [], responsibilities: [], constraints: [] },
      requirements: [],
      sourceRevision: '1',
      revision: '2',
      confirmedRevision: '2',
      visibility: 'unknown',
      createdAt: '',
      provenance: 'user',
      flagged: [{ text: 'Excluded instruction', reason: 'Untrusted' }],
      form: {
        status: 'inspected',
        url: '',
        blockers: [],
        uninspected: [],
        fields: Array.from({ length: 600 }, (_, i) => ({
          label: 'Field ' + i,
          type: 'text',
          required: true,
          visible: true,
          disabled: false,
          accept: '',
          options: [],
          assessed: true,
          condition: '',
          missingAnswer: '',
        })),
      },
    },
  };
  const prompt = promptFor({
    ...context,
    card,
    purpose: 'application-review',
    request: 'Review the requirements',
  });
  expect(Buffer.byteLength(prompt)).toBeLessThan(48000);
  expect(prompt).toContain('pitchcrew_get_card');
  expect(prompt).toContain('applicationContext');
  expect(prompt).toContain('Review the requirements');
  expect(prompt).not.toContain('Untrusted raw posting');
  expect(prompt).not.toContain('Excluded instruction');
});

it('keeps the current turn and job identity readable with large saved inspections', () => {
  const card = {
    ...context.card,
    formAssessments: [
      {
        id: 'assessment',
        cardId: context.card.id,
        roleId: 'scout',
        runId: 'run',
        createdAt: '',
        fields: [],
        blockers: [],
        uninspected: [],
        page: { url: '', title: '', digest: 'fixture', text: 'Inspection'.repeat(20000) },
      },
    ],
  };
  const prompt = chatPromptFor({ ...context, card, messages: [], request: 'New question' });
  expect(Buffer.byteLength(prompt)).toBeLessThan(48000);
  expect(prompt).toContain('Current request: "New question"');
  expect(prompt).toContain('"id":"fixture"');
  expect(prompt).toContain('formAssessments');
  expect(prompt).toContain('pitchcrew_get_card');
  expect(card.formAssessments[0]!.page.text).toHaveLength(200000);
});

it('only offers next-step suggestions when the chat has an eligible team', () => {
  const chat = { ...context, messages: [] };
  expect(chatPromptFor(chat)).not.toContain('"nextStep"');
  const prompt = chatPromptFor({ ...chat, nextStepAgents: [{ id: 'writer', name: 'Writer' }] });
  expect(prompt).toContain('"nextStep"');
  expect(prompt).toContain('"id":"writer"');
  expect(prompt).toContain('automatically starts');
  expect(prompt).not.toContain('Begin the accepted task');
  expect(chatPromptFor({ ...chat, fromHandoff: true })).toContain('Begin the accepted task');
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
