import type { ReasoningLevel, RuntimeId } from '@pitchcrew/core';

// Editorial starting points, not measured runtime rankings. Keep selectors in adapters.
// https://learn.chatgpt.com/docs/models
// https://platform.claude.com/docs/en/models/overview
const sol = ['gpt-6.2-sol', 'gpt-6.1-sol'];
const astra = ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6-astra'];
const terra = 'gpt-6.1-terra';
const luna = 'gpt-6-luna';
const sonnet = 'claude-sonnet-5-5';
const opus = 'claude-opus-5-5';
const haiku = ['claude-haiku-5-5', 'claude-haiku-4-5'];
const neon = 'gemini-4-neon';
const pro = [neon, 'gemini-pro'];
const flash = 'gemini-flash';

interface RecommendationPlan {
  runtime: RuntimeId;
  models: readonly string[];
  reasoning: ReasoningLevel;
}
export const recommendationPlans: Readonly<Record<string, RecommendationPlan>> = {
  scout: {
    runtime: 'codex',
    models: [...sol, terra, ...astra, sonnet, opus, ...pro, luna, flash, ...haiku],
    reasoning: 'medium',
  },
  writer: {
    runtime: 'claude-code',
    models: [opus, sonnet, ...sol, ...astra, ...pro, terra, luna, flash, ...haiku],
    reasoning: 'high',
  },
  reviewer: {
    runtime: 'antigravity-cli',
    models: [neon, ...astra, opus, ...sol, sonnet, 'gemini-pro', terra, luna, ...haiku, flash],
    reasoning: 'high',
  },
  submitter: {
    runtime: 'codex',
    models: [terra, ...sol, sonnet, ...astra, opus, ...pro, luna, flash, ...haiku],
    reasoning: 'medium',
  },
  tracker: {
    runtime: 'codex',
    models: [luna, terra, sonnet, ...sol, ...haiku, flash, ...astra, opus, ...pro],
    reasoning: 'medium',
  },
  documenter: {
    runtime: 'claude-code',
    models: [sonnet, ...sol, ...astra, opus, ...pro, terra, luna, flash, ...haiku],
    reasoning: 'medium',
  },
  'pipeline-coach': {
    runtime: 'codex',
    models: [...astra, opus, ...sol, sonnet, ...pro, terra, luna, ...haiku, flash],
    reasoning: 'high',
  },
  'career-coach': {
    runtime: 'claude-code',
    models: [sonnet, opus, ...sol, ...astra, ...pro, terra, luna, flash, ...haiku],
    reasoning: 'high',
  },
};

export const recommendedRuntimeOrder: readonly RuntimeId[] = [
  'codex',
  'claude-code',
  'opencode',
  'copilot-cli',
  'oh-my-pi',
  'pi',
  'antigravity-cli',
  'kiro-cli',
  'hermes',
  'goose',
  'grok',
];

// Older installed CLI catalogs can still offer useful explicit alternatives.
export const previousModels = [
  'gpt-6-sol',
  'gpt-5.6-sol',
  'gpt-5.6-terra',
  'claude-opus-4-6',
  'claude-sonnet-4-6',
  'gpt-5.6-luna',
  'claude-sonnet-4-5',
  'grok-4.7',
] as const;
