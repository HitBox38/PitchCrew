import type { Run, Skill } from '@pitchcrew/core';
import { runSkillDelivery } from '@pitchcrew/core/skill-delivery';
import { skillAgent } from '@pitchcrew/core/telemetry-skills';
import { observeSkills } from '../telemetry/funnel.ts';
import type { CrewContext } from './types.ts';

// Keyed by (context, runId) so read state never enters RunCapability (copied into browser
// approvals) and automatically spans routine compactions without touching compaction code.
const readsByContext = new WeakMap<CrewContext, Map<string, Set<string>>>();

export const recordSkillRead = (context: CrewContext, runId: string, skillId: string) => {
  let runs = readsByContext.get(context);
  if (!runs) readsByContext.set(context, (runs = new Map()));
  let ids = runs.get(runId);
  if (!ids) runs.set(runId, (ids = new Set()));
  ids.add(skillId);
};

export const snapshotSkillReads = (context: CrewContext, runId: string): Set<string> =>
  new Set(readsByContext.get(context)?.get(runId));

/** Persists per-run skill delivery once, emits telemetry, and clears transient read state. */
export const finishRunSkills = (
  context: CrewContext,
  runId: string,
  assigned?: { skills: readonly Skill[]; selectedSkills?: readonly Skill[] },
) => {
  const runs = readsByContext.get(context);
  const readSkillIds = runs?.get(runId) ?? new Set<string>();
  runs?.delete(runId);
  if (!assigned) return;
  const run = context.board.get<Run>('run', runId);
  // A successful read confirms an agent ran even if the turn was interrupted later.
  if (
    run.skillUsage ||
    (run.status !== 'completed' && run.status !== 'waiting' && readSkillIds.size === 0)
  )
    return;
  const skillUsage = runSkillDelivery(assigned.skills, readSkillIds, assigned.selectedSkills);
  context.board.record('run', { ...run, skillUsage }, run.roleId, 'Recorded run skill usage');
  observeSkills(context, assigned.skills, skillUsage, { agent: skillAgent(run.roleId) });
};
