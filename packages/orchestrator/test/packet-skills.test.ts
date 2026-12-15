import { adapters } from '@pitchcrew/adapters';
import type { Card, Run, TelemetryBatch } from '@pitchcrew/core';
import { runSkillDelivery } from '@pitchcrew/core/skill-delivery';
import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  confirmFixtureApplication,
  finish,
  setup,
  waitForSnapshot,
} from './helpers/daemon.ts';

afterEach(cleanup);

it('counts Scout and Submitter chat skill reads once per run without needing a job or packet', async () => {
  const {
    daemon: { service },
    request,
  } = await setup(false, {
    analytics: { token: 'phc_fixture', host: 'https://analytics.example.invalid' },
  });
  const skill = service.saveSkill({
    name: 'Private title',
    content: 'Fictional instructions',
    scope: 'roles',
    roleIds: ['scout', 'submitter'],
    bundledId: 'career-fit-assessment',
    includeInEveryRun: false,
  });
  vi.spyOn(adapters.demo, 'chat').mockImplementation(async (turn) => {
    for (let read = 0; read < 2; read++)
      await service.agentCall(turn.mcp.env.PITCHCREW_RUN_TOKEN, 'read_skill', {
        input: { skillId: skill.id },
      });
    return { reply: 'Done.' };
  });
  const { result: baseline } = await request<TelemetryBatch>('/telemetry/funnel');
  for (const role of ['scout', 'submitter']) {
    const sent = await request(`/conversations/${role}/messages`, 'POST', {
      content: 'Read the assigned method.',
    });
    expect(sent.response.status).toBe(202);
    const snapshot = await waitForSnapshot(request, (s) =>
      s.runs.some((r) => r.roleId === role && r.status !== 'running'),
    );
    expect(snapshot.runs.find((r) => r.roleId === role)).toMatchObject({
      status: 'completed',
      cardId: null,
      skillUsage: [{ id: skill.id, delivery: 'on_demand' }],
    });
  }
  service.board.rebuild();
  expect(service.board.list<Run>('run').filter((run) => run.skillUsage)).toHaveLength(2);
  const { result } = await request<TelemetryBatch>(`/telemetry/funnel?after=${baseline.cursor}`);
  expect(
    result.observations
      .filter(({ event }) => event === 'agent_starter_skill')
      .map((o) => o.properties),
  ).toEqual(
    ['scout', 'submitter'].map((agent) => ({
      agent,
      starter: 'career-fit-assessment',
      delivery: 'on_demand',
      observed_at_ms: expect.any(Number),
    })),
  );
  expect(JSON.stringify(result)).not.toContain('Private title');
  expect(result.observations.some(({ event }) => event.startsWith('packet_'))).toBe(false);
});

it('excludes internal conversation summarization turns from skill usage and telemetry', async () => {
  const {
    daemon: { service },
    request,
  } = await setup(false, {
    analytics: { token: 'phc_fixture', host: 'https://analytics.example.invalid' },
  });
  service.saveSkill({
    name: 'Standing guidance',
    content: 'Always included.',
    scope: 'roles',
    roleIds: ['scout'],
    bundledId: 'career-fit-assessment',
    includeInEveryRun: true,
  });
  service.saveSkill({
    name: 'On-demand guidance',
    content: 'Available only on normal turns.',
    scope: 'roles',
    roleIds: ['scout'],
    includeInEveryRun: false,
  });
  vi.spyOn(adapters.demo, 'chat').mockResolvedValue({ reply: 'Summary reply.' });
  const initial = await request('/conversations/scout/messages', 'POST', { content: 'Start.' });
  expect(initial.response.status).toBe(202);
  await waitForSnapshot(request, (s) => s.runs.some((r) => r.status === 'completed'));

  const { result: baseline } = await request<TelemetryBatch>('/telemetry/funnel');
  const continued = await request('/conversations/scout/continue', 'POST', {});
  expect(continued.response.status).toBe(202);
  const snapshot = await waitForSnapshot(
    request,
    (s) => s.runs.filter((r) => r.status === 'completed').length === 3,
  );
  const summarizeRun = snapshot.runs.find(
    (run) =>
      run.requestId &&
      service.board.get<{ summarize?: boolean }>('chat_request', run.requestId).summarize,
  );
  expect(summarizeRun).toBeDefined();
  expect(summarizeRun?.skillUsage).toBeUndefined();
  const { result } = await request<TelemetryBatch>(`/telemetry/funnel?after=${baseline.cursor}`);
  // Only the normal continuation turn (not the summarization turn) reports skill usage.
  expect(result.observations.filter(({ event }) => event === 'agent_skill_usage')).toHaveLength(1);
});

it('records Writer delivery once per saved packet and only relays counts and catalog identities', async () => {
  const { daemon, request } = await setup(false, {
    analytics: { token: 'phc_fixture', host: 'https://analytics.example.invalid' },
  });
  const { service } = daemon;
  await service.saveProfile('profile.md', '# Example Candidate\n\n- Built React interfaces.\n');
  const { result: card } = await request<Card>('/cards', 'POST', {
    company: 'Fictional Studio',
    title: 'Engineer',
    description: 'Build React interfaces.',
  });
  await confirmFixtureApplication(request, card.id);
  await request(`/cards/${card.id}/move`, 'POST', { state: 'shortlisted' });
  const input = {
    name: 'Private method',
    content: 'Private instructions',
    scope: 'roles',
    roleIds: ['writer'],
    includeInEveryRun: false,
  };
  const automatic = service.saveSkill({ ...input, name: 'humanizer', includeInEveryRun: true });
  const read = service.saveSkill({ ...input, bundledId: 'career-application-tailoring' });
  const unused = service.saveSkill({
    ...input,
    name: 'Renamed',
    source: {
      url: 'https://skills.sh/claude-office-skills/skills/cover-letter',
      repository: 'claude-office-skills/skills',
      path: 'cover-letter/SKILL.md',
      blobSha: 'a'.repeat(40),
      fetchedAt: new Date().toISOString(),
    },
  });
  expect(runSkillDelivery([read, read], new Set([read.id]), [read])).toEqual([
    { id: read.id, delivery: 'selected' },
  ]);
  const original = adapters.demo.run.bind(adapters.demo);
  vi.spyOn(adapters.demo, 'run').mockImplementationOnce(async (context) => {
    for (const skill of [read, read, automatic])
      await service.agentCall(context.mcp.env.PITCHCREW_RUN_TOKEN!, 'read_skill', {
        input: { skillId: skill.id },
      });
    service.saveSkill({ ...input, includeInEveryRun: true }, unused.id);
    return original(context);
  });
  const { result: baseline } = await request<TelemetryBatch>('/telemetry/funnel');
  const run = async (roleId: string) => {
    const response = await request<Run>(`/cards/${card.id}/run`, 'POST', { roleId });
    const snapshot = await finish(request, response.result.id);
    return snapshot.cards.find((item) => item.id === card.id)!;
  };
  const deliveries = [
    { id: automatic.id, delivery: 'automatic' },
    { id: read.id, delivery: 'on_demand' },
    { id: unused.id, delivery: 'available' },
  ];
  expect((await run('writer')).packetSkills).toEqual(deliveries);
  expect((await run('reviewer')).packetSkills).toEqual(deliveries);
  service.board.rebuild();
  expect(service.board.get<Card>('card', card.id).packetSkills).toEqual(deliveries);
  const readUsage = async () =>
    (
      await request<TelemetryBatch>(`/telemetry/funnel?after=${baseline.cursor}`)
    ).result.observations.map(({ event, properties }) => ({ event, properties }));
  const initial = { observed_at_ms: expect.any(Number), draft_kind: 'initial' };
  const observations = await readUsage();
  expect(observations.filter((item) => item.event.startsWith('agent_'))).toMatchObject([
    {
      event: 'agent_skill_usage',
      properties: { agent: 'writer', assigned_count: 3, delivered_count: 2 },
    },
    {
      event: 'agent_starter_skill',
      properties: {
        agent: 'writer',
        starter: 'career-application-tailoring',
        delivery: 'on_demand',
      },
    },
    {
      event: 'agent_starter_skill',
      properties: { agent: 'writer', starter: 'cover-letter', delivery: 'available' },
    },
    {
      event: 'agent_skill_usage',
      properties: { agent: 'reviewer', assigned_count: 0, delivered_count: 0 },
    },
  ]);
  expect(observations.filter((item) => item.event.startsWith('packet_'))).toEqual([
    {
      event: 'packet_skill_usage',
      properties: {
        ...initial,
        assigned_count: 3,
        delivered_count: 2,
        automatic_count: 1,
        selected_count: 0,
        on_demand_count: 1,
      },
    },
    {
      event: 'packet_starter_skill',
      properties: {
        ...initial,
        starter: 'career-application-tailoring',
        delivery: 'on_demand',
      },
    },
    {
      event: 'packet_starter_skill',
      properties: {
        ...initial,
        starter: 'cover-letter',
        delivery: 'available',
      },
    },
  ]);
  service.board.move(card.id, 'changes_requested', 'user');
  for (const skill of [automatic, read, unused]) service.deleteSkill(skill.id);
  expect((await run('writer')).packetSkills).toEqual([]);
  expect((await readUsage()).filter((item) => item.event.startsWith('packet_')).slice(3)).toEqual([
    {
      event: 'packet_skill_usage',
      properties: {
        observed_at_ms: expect.any(Number),
        draft_kind: 'revision',
        assigned_count: 0,
        delivered_count: 0,
        automatic_count: 0,
        selected_count: 0,
        on_demand_count: 0,
      },
    },
  ]);
});
