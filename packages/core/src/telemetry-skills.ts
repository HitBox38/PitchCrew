import type { SkillDelivery } from './skill-delivery.ts';
import { defaultRoleIds } from './states.ts';

/** Keep the renderer allowlist independent of the catalog's instruction bodies. */
const starters = new Set([
  'career-fit-assessment',
  'career-application-tailoring',
  'career-application-review',
  'career-interview-preparation',
  'career-interview-practice',
  'career-interview-debrief',
  'career-planning',
  'career-offer-evaluation',
  'career-company-research',
  'career-linkedin-drafting',
  'hiring-panel',
  'prompt-injection-guard',
  'improve-system',
  'cover-letter',
  'humanizer',
  'resume-bullet-writer',
  'unslop',
  'view-pdf',
  'article-writing',
  'grilling',
  'research',
  'writing-fragments',
  'writing-shape',
]);

export type SkillUsageEvent =
  | 'packet_skill_usage'
  | 'packet_starter_skill'
  | 'agent_skill_usage'
  | 'agent_starter_skill';
const agents = new Set<string>(defaultRoleIds);
export const skillAgent = (roleId: string) => (agents.has(roleId) ? roleId : 'custom');
export type SkillUsageScope = { draft_kind: 'initial' | 'revision' } | { agent: string };
export type SkillUsageProperties = SkillUsageScope &
  (
    | { starter: string; delivery: SkillDelivery['delivery'] }
    | {
        assigned_count: number;
        delivered_count: number;
        automatic_count: number;
        selected_count: number;
        on_demand_count: number;
      }
  );
export const isSkillUsageEvent = (event: string): event is SkillUsageEvent =>
  event === 'packet_skill_usage' ||
  event === 'packet_starter_skill' ||
  event === 'agent_skill_usage' ||
  event === 'agent_starter_skill';

const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;
const validDelivery = (value: unknown): value is SkillDelivery['delivery'] =>
  value === 'automatic' || value === 'selected' || value === 'on_demand' || value === 'available';

/** Rebuild the payload at the daemon, relay and SDK boundaries. */
export const sanitizeSkillUsageEvent = (
  event: SkillUsageEvent,
  input: Record<string, unknown>,
): SkillUsageProperties | null => {
  let scope: SkillUsageScope;
  if (event === 'agent_skill_usage' || event === 'agent_starter_skill') {
    const { agent } = input;
    if (typeof agent !== 'string' || skillAgent(agent) !== agent) return null;
    scope = { agent };
  } else {
    const { draft_kind } = input;
    if (draft_kind !== 'initial' && draft_kind !== 'revision') return null;
    scope = { draft_kind };
  }
  if (event === 'packet_starter_skill' || event === 'agent_starter_skill') {
    const { starter, delivery } = input;
    if (typeof starter !== 'string' || !starters.has(starter) || !validDelivery(delivery))
      return null;
    return { ...scope, starter, delivery };
  }
  const { assigned_count, automatic_count, selected_count, on_demand_count } = input;
  if (
    !count(assigned_count) ||
    !count(automatic_count) ||
    !count(selected_count) ||
    !count(on_demand_count)
  )
    return null;
  const delivered_count = automatic_count + selected_count + on_demand_count;
  if (delivered_count > assigned_count) return null;
  return {
    ...scope,
    assigned_count,
    delivered_count,
    automatic_count,
    selected_count,
    on_demand_count,
  };
};
