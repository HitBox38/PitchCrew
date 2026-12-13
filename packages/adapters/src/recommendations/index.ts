import { workflowSeat } from '@pitchcrew/core/states';
import type {
  ReasoningLevel,
  RuntimeInfo,
  RuntimeModel,
  RuntimeRecommendation,
} from '@pitchcrew/core';
import { recommendationModel } from './models.ts';
import { recommendationPlans, recommendedRuntimeOrder, previousModels } from './plans.ts';

export const hasRuntimeRecommendation = (roleId: string): boolean => {
  return Object.hasOwn(recommendationPlans, roleId);
};

const selectModel = (runtime: RuntimeInfo, key: string, effort: ReasoningLevel) => {
  const matches = runtime.models.filter((model) => recommendationModel(runtime.id, model) === key);
  // Cursor embeds effort in the selector; preserve that exact native value.
  return matches.find((model) => model.value.endsWith(`-${effort}`)) ?? matches[0];
};

const configuration = (
  runtime: RuntimeInfo,
  model: RuntimeModel | undefined,
  effort: ReasoningLevel,
): RuntimeRecommendation => {
  const levels = model?.reasoning?.levels ?? [];
  return {
    runtime: runtime.id,
    model: model?.value ?? '',
    reasoning: levels.includes(effort) ? effort : null,
    available: runtime.available,
    modelSource: runtime.modelSource,
    detail: !runtime.available
      ? 'Install this recommended runtime and configure its native sign-in before enabling the agent.'
      : !model
        ? 'No recommended model was reported. Using CLI default; check native sign-in and model access.'
        : runtime.modelSource === 'runtime'
          ? 'Recommended from installed runtimes and their reported models. Model access remains managed by the CLI.'
          : 'Recommended runtime is installed. This model is a suggestion; check native sign-in and model access.',
  };
};

export const recommendRuntime = (
  roleId: string,
  runtimes: readonly RuntimeInfo[],
  seat = workflowSeat({ id: roleId }),
): RuntimeRecommendation => {
  if (!hasRuntimeRecommendation(roleId))
    throw new Error('Runtime recommendations are available for built-in agents.');
  const plan = recommendationPlans[roleId];
  const order = [plan.runtime, ...recommendedRuntimeOrder.filter((id) => id !== plan.runtime)];
  // Filter before the preferred model shortcut. A chat-only install must never displace a
  // compatible runtime, even when its model is a better match.
  const eligible = order.flatMap((id) =>
    runtimes.filter(
      (runtime) => runtime.id === id && (seat === 'chat' || runtime.applicationIsolation),
    ),
  );
  const installed = eligible.filter((runtime) => runtime.available);
  const candidates = installed.length ? installed : eligible.slice(0, 1);
  if (!candidates.length)
    throw new Error(
      seat !== 'chat' && runtimes.some((runtime) => order.includes(runtime.id))
        ? 'No registered runtime can isolate application work for this seat.'
        : 'The recommended runtime is not registered.',
    );
  // Antigravity has a static catalog only. Allow its first-choice model for Reviewer
  // without promoting other suggestions over verified alternatives.
  const preferred = candidates.find((runtime) => runtime.id === plan.runtime);
  if (preferred?.id === 'antigravity-cli') {
    const model = selectModel(preferred, plan.models[0], plan.reasoning);
    if (model) return configuration(preferred, model, plan.reasoning);
  }
  // Native catalogs win over unverified suggestions, then model fit, then runtime preference.
  for (const source of ['runtime', 'fallback'] as const)
    for (const key of [...plan.models, ...previousModels])
      for (const runtime of candidates.filter((runtime) => runtime.modelSource === source)) {
        const model = selectModel(runtime, key, plan.reasoning);
        if (model) return configuration(runtime, model, plan.reasoning);
      }
  return configuration(candidates[0], undefined, plan.reasoning);
};
