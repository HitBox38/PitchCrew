import {
  defaultRoleIds,
  type RuntimeId,
  type RuntimeInfo,
  type RuntimeModel,
} from '@pitchcrew/core';
import { describe, expect, it } from 'vitest';
import { adapters, recommendRuntime, suggestedModels } from '../src/index.ts';

const runtime = (id: RuntimeId, models: RuntimeModel[] = [], available = true): RuntimeInfo => {
  return {
    id,
    applicationIsolation: adapters[id].applicationIsolation === true,
    available,
    version: 'fixture',
    detail: '',
    models,
    modelSource: 'runtime',
    modelDetail: '',
  };
};
const sol: RuntimeModel = {
  value: 'gpt-6.2-sol',
  label: 'Sol',
  reasoning: { levels: ['low', 'medium', 'high'] },
};
const astra: RuntimeModel = { ...sol, value: 'gpt-6.3-astra', label: 'Astra' };
const terra: RuntimeModel = { ...sol, value: 'gpt-6.1-terra', label: 'Terra' };
const luna: RuntimeModel = { ...sol, value: 'gpt-6-luna', label: 'Luna' };
const opus: RuntimeModel = { ...sol, value: 'opus', label: 'Opus' };
const sonnet: RuntimeModel = { ...sol, value: 'sonnet', label: 'Sonnet' };

describe('role runtime recommendations', () => {
  it('selects role-specific models and supported reasoning without changing the catalogs', () => {
    const runtimes = [
      runtime('codex', [sol, { ...astra, value: 'gpt-6.2-astra' }, astra, terra, luna]),
      runtime('claude-code', [sonnet, opus]),
    ];
    const before = structuredClone(runtimes);
    expect(defaultRoleIds.map((id) => recommendRuntime(id, runtimes))).toMatchObject([
      { runtime: 'codex', model: sol.value, reasoning: 'medium' },
      { runtime: 'claude-code', model: 'opus', reasoning: 'high' },
      { runtime: 'codex', model: astra.value, reasoning: 'high' },
      { runtime: 'codex', model: terra.value, reasoning: 'medium' },
      { runtime: 'codex', model: luna.value, reasoning: 'medium' },
      { runtime: 'claude-code', model: 'sonnet', reasoning: 'medium' },
      { runtime: 'codex', model: astra.value, reasoning: 'high' },
      { runtime: 'claude-code', model: 'sonnet', reasoning: 'high' },
    ]);
    expect(runtimes).toEqual(before);
  });

  it('prefers Neon specifically for review even when Carbon is listed first', () => {
    const catalog = suggestedModels(adapters['antigravity-cli']);
    const agy = {
      ...runtime('antigravity-cli'),
      ...catalog,
      models: [...catalog.models].reverse(),
    };
    const codex = runtime('codex', [astra]);
    expect(recommendRuntime('reviewer', [codex, agy])).toMatchObject({
      runtime: 'antigravity-cli',
      model: 'gemini-4-neon',
      reasoning: 'high',
      modelSource: 'fallback',
    });
    expect(recommendRuntime('pipeline-coach', [codex, agy]).model).toBe(astra.value);
    const models = agy.models.filter((model) => model.value === 'gemini-4-carbon');
    expect(recommendRuntime('reviewer', [codex, runtime('antigravity-cli', models)]).model).toBe(
      astra.value,
    );
  });

  it('skips chat-only installs before ranking preferred models for application seats', () => {
    const agy = {
      ...runtime('antigravity-cli'),
      ...suggestedModels(adapters['antigravity-cli']),
      applicationIsolation: false,
    };
    const codex = runtime('codex', [astra]);
    for (const id of ['reviewer', 'writer', 'scout'])
      expect(recommendRuntime(id, [agy, codex]).runtime).toBe('codex');
    expect(recommendRuntime('reviewer', [agy, codex], 'chat').runtime).toBe('antigravity-cli');
    expect(recommendRuntime('reviewer', [agy, { ...codex, available: false }])).toMatchObject({
      runtime: 'codex',
      available: false,
    });
    expect(() => recommendRuntime('reviewer', [agy])).toThrow(
      'No registered runtime can isolate application work for this seat.',
    );
  });

  it('uses the preferred model through another installed runtime before a weaker model', () => {
    expect(
      recommendRuntime('reviewer', [
        runtime('codex', [sol]),
        runtime('opencode', [{ ...astra, value: `openai/${astra.value}` }]),
      ]),
    ).toMatchObject({ runtime: 'opencode', model: `openai/${astra.value}`, reasoning: 'high' });
    expect(
      recommendRuntime('reviewer', [
        runtime('codex', [astra], false),
        runtime('claude-code', [sonnet]),
      ]),
    ).toMatchObject({ runtime: 'claude-code', model: 'sonnet', available: true });
  });

  it('prefers native catalogs to unverified suggestions and respects a successful empty catalog', () => {
    const fallback: RuntimeInfo = { ...runtime('codex'), ...suggestedModels(adapters.codex) };
    expect(
      recommendRuntime('reviewer', [fallback, runtime('claude-code', [sonnet])]),
    ).toMatchObject({ runtime: 'claude-code', model: 'sonnet', modelSource: 'runtime' });
    expect(recommendRuntime('scout', [runtime('codex')])).toMatchObject({
      runtime: 'codex',
      model: '',
      reasoning: null,
    });
  });

  it('never invents unsupported reasoning or selects an unknown first model', () => {
    expect(
      recommendRuntime('scout', [
        runtime('codex', [{ ...sol, reasoning: { levels: ['low', 'high'] } }]),
      ]).reasoning,
    ).toBeNull();
    expect(
      recommendRuntime('scout', [runtime('codex', [{ value: 'unknown', label: 'GPT-6.2 Sol' }])]),
    ).toMatchObject({ model: '', reasoning: null });
    expect(() => recommendRuntime('constructor', [runtime('codex', [sol])])).toThrow('built-in');
  });

  it('keeps the preferred setup visible when no supported runtime is installed', () => {
    const runtimes = Object.values(adapters).map((adapter) => ({
      ...runtime(adapter.id, [], false),
      ...suggestedModels(adapter),
    }));
    expect(recommendRuntime('writer', runtimes)).toMatchObject({
      runtime: 'claude-code',
      model: 'opus',
      reasoning: 'high',
      available: false,
    });
    expect(recommendRuntime('reviewer', runtimes)).toMatchObject({
      runtime: 'antigravity-cli',
      model: 'gemini-4-neon',
      available: false,
    });
  });

  it.each([
    ['codex', 'gpt-6-astra'],
    ['claude-code', 'opus'],
    ['opencode', 'openai/gpt-6-astra'],
    ['copilot-cli', 'claude-opus-5.5'],
    ['antigravity-cli', 'gemini-4-neon'],
    ['kiro-cli', 'claude-opus-4.6'],
    ['pi', 'anthropic/claude-opus-5-5'],
    ['oh-my-pi', 'openai/gpt-6-astra'],
    ['hermes', 'openrouter:anthropic/claude-opus-5-5'],
    ['goose', 'anthropic/claude-opus-5-5'],
    ['grok', 'grok-4.7'],
  ] as const)('considers %s when it is the installed alternative', (id, value) => {
    expect(
      recommendRuntime('pipeline-coach', [runtime(id, [{ value, label: 'Fixture' }])]),
    ).toMatchObject({ runtime: id, model: value, reasoning: null, available: true });
  });
});
