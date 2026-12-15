import type { CrewContext } from '../crew/types.ts';
import type { DiagnosticSanitizer, Skill } from '@pitchcrew/core';
import { baseSkills } from '@pitchcrew/core/base-skills';
import type { SkillDelivery } from '@pitchcrew/core/skill-delivery';
import {
  isSkillUsageEvent,
  sanitizeSkillUsageEvent,
  type SkillUsageScope,
} from '@pitchcrew/core/telemetry-skills';
import { matchesStarterSource } from '../crew/skills.ts';

export const sanitizeFunnelObservation: DiagnosticSanitizer = (event, input) => {
  if (event === 'workflow_started' || event === 'packet_exported')
    return { observed_at_ms: Date.now() };
  if (!isSkillUsageEvent(event)) return null;
  const properties = sanitizeSkillUsageEvent(event, input);
  return properties && { ...properties, observed_at_ms: Date.now() };
};

/** Keep run and saved-draft populations separate. Only reviewed catalog identities leave here. */
export const observeSkills = (
  context: CrewContext,
  skills: readonly Skill[],
  deliveries: readonly SkillDelivery[],
  scope: SkillUsageScope,
) => {
  if (!context.funnelUsage) return;
  try {
    const counts = { automatic: 0, selected: 0, on_demand: 0, available: 0 };
    const starters = new Map<string, SkillDelivery['delivery']>();
    const assigned = new Map(skills.map((skill) => [skill.id, skill]));
    for (const { id, delivery } of deliveries) {
      counts[delivery]++;
      const skill = assigned.get(id);
      const starter = skill && baseSkills.find((entry) => matchesStarterSource(skill, entry));
      if (!starter) continue;
      // Multiple local copies still represent one catalog skill per observation.
      const previous = starters.get(starter.name);
      if (!previous || priority[delivery] > priority[previous])
        starters.set(starter.name, delivery);
    }
    const [summaryEvent, starterEvent] =
      'agent' in scope
        ? (['agent_skill_usage', 'agent_starter_skill'] as const)
        : (['packet_skill_usage', 'packet_starter_skill'] as const);
    context.funnelUsage.record(summaryEvent, {
      ...scope,
      assigned_count: deliveries.length,
      delivered_count: counts.automatic + counts.selected + counts.on_demand,
      automatic_count: counts.automatic,
      selected_count: counts.selected,
      on_demand_count: counts.on_demand,
    });
    for (const [starter, delivery] of starters)
      context.funnelUsage.record(starterEvent, {
        ...scope,
        starter,
        delivery,
      });
  } catch {
    /* Analytics cannot interrupt a run. */
  }
};

// Prefer explicit or active delivery over passive inclusion when multiple local copies exist.
const priority = { available: 0, automatic: 1, on_demand: 2, selected: 3 };

export const observeBoardDispatch = (context: CrewContext, requestId: string, runId: string) => {
  if (!context.funnelUsage) return;
  try {
    // Quota holds and explicit retries can replace the delivery's runId. Saved runs retain it.
    const earlier = context.board.db
      .prepare(
        `SELECT 1 FROM entities WHERE kind='run' AND id<>?
         AND json_extract(json,'$.requestId')=? AND json_extract(json,'$.mode')='workflow'
         AND COALESCE(json_extract(json,'$.purpose'),'')<>'source-extraction' LIMIT 1`,
      )
      .get(runId, requestId);
    if (!earlier) context.funnelUsage.record('workflow_started', {});
  } catch {
    /* Usage collection cannot interrupt queue delivery. */
  }
};
