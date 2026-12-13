import { adapters } from '@pitchcrew/adapters';
import {
  baseRoutines,
  defaultRoleIds,
  type Card,
  type Role,
  type Run,
  type RuntimeId,
  type RuntimeRecommendation,
  type Snapshot,
} from '@pitchcrew/core';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, confirmFixtureApplication, finish, setup } from './helpers/daemon.ts';
const installed = (ids: RuntimeId[]) => {
  for (const adapter of Object.values(adapters)) {
    vi.spyOn(adapter, 'detect').mockImplementation(async () => ({
      id: adapter.id,
      available: ids.includes(adapter.id),
      version: 'fixture',
      detail: '',
    }));
    if (adapter.listModels) vi.spyOn(adapter, 'listModels').mockResolvedValue(adapter.models);
  }
};

afterEach(cleanup);

it('recommends and runs an isolated Antigravity packet review only on a compatible installation', async () => {
  installed(['demo', 'codex', 'antigravity-cli']);
  const agy = adapters['antigravity-cli'];
  let version = '1.5.29';
  let applicationSettingsProblem: string | undefined;
  vi.mocked(agy.detect).mockImplementation(async () => ({
    id: agy.id,
    available: true,
    version,
    detail: '',
    ...(applicationSettingsProblem ? { applicationSettingsProblem } : {}),
  }));
  const run = vi.spyOn(agy, 'run').mockImplementation(adapters.demo.run);
  const { request, daemon } = await setup();
  const { service } = daemon;
  expect((await service.runtimeRecommendation('reviewer')).runtime).toBe('codex');
  expect(service.runtimes.find((runtime) => runtime.id === agy.id)).toMatchObject({
    available: true,
    applicationIsolation: false,
    applicationIsolationProblem: expect.stringContaining('1.5.30'),
  });
  const reviewer = service.board.get<Role>('role', 'reviewer');
  const saved = await request('/roles/reviewer', 'PUT', {
    ...reviewer,
    runtime: agy.id,
    model: 'gemini-4-neon',
    reasoning: 'high',
  });
  expect(saved.response.status).toBe(200);
  await request('/profile', 'PUT', {
    name: 'profile.md',
    content: '# Example Candidate\n\n- Built React interfaces.\n',
  });
  const card = service.createCard({
    company: 'Fixture',
    title: 'Engineer',
    description: 'Raw posting text.',
  });
  await confirmFixtureApplication(request, card.id);
  await request(`/cards/${card.id}/move`, 'POST', { state: 'shortlisted' });
  const start = (roleId: string) => request<Run>(`/cards/${card.id}/run`, 'POST', { roleId });
  const draft = await start('writer');
  expect(draft.response.status).toBe(202);
  await finish(request, draft.result.id);
  expect((await start('reviewer')).response.status).toBe(400);
  expect(run).not.toHaveBeenCalled();

  version = '1.5.30';
  applicationSettingsProblem = 'Repair the native settings file.';
  expect((await service.runtimeRecommendation('reviewer')).runtime).toBe('codex');
  expect(service.runtimes.find((runtime) => runtime.id === agy.id)).toMatchObject({
    available: true,
    applicationIsolation: false,
    applicationIsolationProblem: applicationSettingsProblem,
  });
  expect((await start('reviewer')).response.status).toBe(400);
  expect(run).not.toHaveBeenCalled();

  applicationSettingsProblem = undefined;
  await service.runtimeModels(agy.id, true);
  const snapshot = (await request<Snapshot>('/snapshot')).result;
  const repaired = snapshot.runtimes.find((runtime) => runtime.id === agy.id);
  expect(repaired).toMatchObject({ available: true, applicationIsolation: true });
  expect(repaired?.applicationSettingsProblem).toBeUndefined();
  expect(repaired?.applicationIsolationProblem).toBeUndefined();
  expect(await service.runtimeRecommendation('reviewer')).toMatchObject({
    runtime: agy.id,
    model: 'gemini-4-neon',
    reasoning: 'high',
  });
  const review = await start('reviewer');
  expect(review.response.status).toBe(202);
  await finish(request, review.result.id);
  expect(run).toHaveBeenCalledWith(
    expect.objectContaining({
      purpose: 'application-review',
      card: expect.objectContaining({ description: '', packet: expect.any(Object) }),
    }),
  );
  expect(service.board.get<Card>('card', card.id).state).toBe('agreed');
});

it('detects all runtimes and seeds paused production roles from native models and reasoning', async () => {
  installed(['codex', 'claude-code', 'opencode']);
  const { daemon, directory, request } = await setup(false, { dev: false });
  const { result } = await request<Snapshot>('/snapshot');
  expect(
    result.roles.map(({ id, runtime, model, reasoning, enabled }) => ({
      id,
      runtime,
      model,
      reasoning,
      enabled,
    })),
  ).toEqual([
    { id: 'scout', runtime: 'codex', model: 'gpt-6.2-sol', reasoning: 'medium', enabled: false },
    { id: 'writer', runtime: 'claude-code', model: 'opus', reasoning: 'high', enabled: false },
    { id: 'reviewer', runtime: 'codex', model: 'gpt-6.2-astra', reasoning: 'high', enabled: false },
    {
      id: 'submitter',
      runtime: 'codex',
      model: 'gpt-6.1-terra',
      reasoning: 'medium',
      enabled: false,
    },
    { id: 'tracker', runtime: 'codex', model: 'gpt-6-luna', reasoning: 'medium', enabled: false },
    {
      id: 'documenter',
      runtime: 'claude-code',
      model: 'sonnet',
      reasoning: 'medium',
      enabled: false,
    },
    {
      id: 'pipeline-coach',
      runtime: 'codex',
      model: 'gpt-6.2-astra',
      reasoning: 'high',
      enabled: false,
    },
    {
      id: 'career-coach',
      runtime: 'claude-code',
      model: 'sonnet',
      reasoning: 'high',
      enabled: false,
    },
  ]);
  for (const adapter of Object.values(adapters).filter((adapter) => adapter.id !== 'demo'))
    expect(adapter.detect).toHaveBeenCalled();
  expect(adapters['claude-code'].listModels).toHaveBeenCalledOnce();
  expect(adapters.codex.listModels).toHaveBeenCalledOnce();
  expect(result.runs).toEqual([]);
  expect(result.routines).toHaveLength(baseRoutines.length);
  expect(result.routines.every((routine) => !routine.enabled)).toBe(true);
  const { readFile } = await import('node:fs/promises');
  expect(await readFile(`${directory}/roles/scout/AGENTS.md`, 'utf8')).toContain(
    result.roles[0].instructions,
  );
  daemon.service.board.rebuild();
  expect(daemon.service.board.list<Role>('role')).toEqual(result.roles);
});

it('requires Codex CLI 0.159.0 for Terra when discovery falls back to suggestions', async () => {
  installed(['codex']);
  let version = 'codex-cli 0.158.9';
  vi.mocked(adapters.codex.detect).mockImplementation(async () => ({
    id: 'codex',
    available: true,
    version,
    detail: '',
  }));
  vi.mocked(adapters.codex.listModels!).mockRejectedValue(new Error('Fixture discovery failure'));
  const { daemon } = await setup(false, { dev: false });
  expect(daemon.service.board.get<Role>('role', 'submitter')).toMatchObject({
    model: 'gpt-6.2-sol',
    reasoning: 'medium',
  });
  for (const [detectedVersion, expected] of [
    ['codex-cli 0.159.0', 'gpt-6.1-terra'],
    ['codex-cli 0.159.0-rc.1', 'gpt-6.2-sol'],
    ['unknown', 'gpt-6.2-sol'],
  ]) {
    version = detectedVersion;
    await daemon.service.detect();
    const catalog = await daemon.service.runtimeModels('codex');
    expect(catalog.models.some((model) => model.value === 'gpt-6.1-terra')).toBe(
      expected === 'gpt-6.1-terra',
    );
    await expect(daemon.service.runtimeRecommendation('submitter')).resolves.toMatchObject({
      runtime: 'codex',
      model: expected,
      modelSource: 'fallback',
      reasoning: 'medium',
    });
  }
});

it('rechecks machine availability on every recommendation and leaves saved roles unchanged until settings are saved', async () => {
  installed(['codex', 'claude-code']);
  const { daemon, request } = await setup(false, { dev: false });
  const saved = daemon.service.board.get<Role>('role', 'reviewer');
  const before = daemon.service.board.events();
  vi.mocked(adapters.codex.detect).mockResolvedValue({
    id: 'codex',
    available: false,
    version: '',
    detail: 'Removed fixture',
  });
  const recommendation = await request<RuntimeRecommendation>(
    '/roles/reviewer/runtime-recommendation',
    'POST',
  );
  expect(recommendation.response.status).toBe(200);
  expect(recommendation.result).toMatchObject({
    runtime: 'claude-code',
    model: 'opus',
    reasoning: 'high',
    available: true,
  });
  expect(daemon.service.board.events()).toEqual(before);
  expect(daemon.service.board.get<Role>('role', 'reviewer')).toEqual(saved);
  const updated = await request<Role>('/roles/reviewer', 'PUT', {
    ...saved,
    runtime: recommendation.result.runtime,
    model: recommendation.result.model,
    reasoning: recommendation.result.reasoning,
  });
  expect(updated.response.status).toBe(200);
  expect(updated.result).toMatchObject({
    runtime: 'claude-code',
    model: 'opus',
    reasoning: 'high',
    enabled: false,
  });
  const checks = vi.mocked(adapters.codex.detect).mock.calls.length;
  await request('/roles/reviewer/runtime-recommendation', 'POST');
  expect(vi.mocked(adapters.codex.detect).mock.calls.length).toBeGreaterThan(checks);
});

it('backfills only missing roles on restart without changing custom or retired defaults', async () => {
  installed(['codex', 'claude-code']);
  const { daemon } = await setup(false, { dev: false });
  const role = daemon.service.board.get<Role>('role', 'scout');
  const customized = {
    ...role,
    name: 'My scout',
    runtime: 'claude-code' as const,
    model: 'haiku',
    reasoning: null,
    retiredAt: '2026-10-06T00:00:00Z',
  };
  daemon.service.board.record('role', customized, 'user', 'Fictional retired default');
  const before = daemon.service.board.list<Role>('role');
  await daemon.service.initialize(false);
  expect(daemon.service.board.list<Role>('role')).toEqual(before);
  await expect(daemon.service.runtimeRecommendation('scout')).rejects.toThrow('retired');
});

it('keeps preferred setups paused when no runtime is installed and preserves deterministic Demo defaults', async () => {
  installed([]);
  const production = await setup(false, { dev: false });
  expect(production.daemon.service.board.list<Role>('role')).toHaveLength(defaultRoleIds.length);
  expect(production.daemon.service.board.get<Role>('role', 'scout')).toMatchObject({
    runtime: 'codex',
    model: 'gpt-6.2-sol',
    reasoning: 'medium',
    enabled: false,
  });
  expect(production.daemon.service.board.get<Role>('role', 'submitter')).toMatchObject({
    model: 'gpt-6.2-sol',
    reasoning: 'medium',
    enabled: false,
  });
  const development = await setup();
  expect(
    development.daemon.service.board
      .list<Role>('role')
      .every(
        (role) =>
          role.runtime === 'demo' && role.model === '' && role.reasoning == null && role.enabled,
      ),
  ).toBe(true);
});

it('restricts recommendations to user sessions and rejects custom roles', async () => {
  installed([]);
  const { daemon, request } = await setup();
  const response = await fetch(`${daemon.url}/api/roles/scout/runtime-recommendation`, {
    method: 'POST',
    headers: { 'x-pitchcrew-client': 'ui', authorization: 'Bearer fictional-agent-token' },
  });
  expect(response.status).toBe(403);
  expect((await request('/roles/missing/runtime-recommendation', 'POST')).response.status).toBe(
    400,
  );
  const template = daemon.service.board.get<Role>('role', 'scout');
  daemon.service.board.record(
    'role',
    { ...template, id: 'custom-helper' },
    'user',
    'Fixture custom role',
  );
  expect(
    (await request('/roles/custom-helper/runtime-recommendation', 'POST')).response.status,
  ).toBe(400);
});
