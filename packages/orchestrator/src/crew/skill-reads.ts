import type { CrewContext, RunCapability } from './types.ts';

// Browser approval records copy the capability. Read history belongs only to the running turn.
const reads = new WeakMap<RunCapability, Set<string>>();

export const registerSkillRun = (
  context: CrewContext,
  token: string,
  capability: RunCapability,
  previous?: RunCapability,
) => {
  const ids = (previous && reads.get(previous)) ?? new Set<string>();
  reads.set(capability, ids);
  context.capabilities.set(token, capability);
  return ids;
};

export const recordSkillRead = (capability: RunCapability, id: string) => {
  reads.get(capability)?.add(id);
};
