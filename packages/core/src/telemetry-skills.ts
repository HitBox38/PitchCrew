import { skillDeliveryModes, type SkillDeliveryMode } from './skill-delivery.ts';
import { defaultRoleIds } from './states.ts';

/** Keep the renderer allowlist independent of the catalog's instruction bodies. */
export const starterSkillNames = [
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
] as const;

export const skillUsageEvents = [
  'packet_skill_usage',
  'packet_starter_skill',
  'agent_skill_usage',
  'agent_starter_skill',
] as const;
export type SkillUsageEvent = (typeof skillUsageEvents)[number];

export type SkillUsageScope = { draft_kind: 'initial' | 'revision' } | { agent: string };
export type SkillUsageProperties = SkillUsageScope &
  (
    | { starter: string; delivery: SkillDeliveryMode }
    | {
        assigned_count: number;
        delivered_count: number;
        automatic_count: number;
        selected_count: number;
        on_demand_count: number;
      }
  );

// Matches the 100-skill workspace cap enforced by saveSkill.
const maxSkillCount = 100;
const starters = new Set<string>(starterSkillNames);
const usageEventSet = new Set<string>(skillUsageEvents);
const deliveryModes = new Set<string>(skillDeliveryModes);
const defaultAgents = new Set<string>(defaultRoleIds);
const allowedAgents = new Set<string>([...defaultRoleIds, 'custom']);

export const skillAgent = (roleId: string) => (defaultAgents.has(roleId) ? roleId : 'custom');

export const isSkillUsageEvent = (event: string): event is SkillUsageEvent =>
  usageEventSet.has(event);

const validCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= maxSkillCount;

const validDelivery = (value: unknown): value is SkillDeliveryMode =>
  typeof value === 'string' && deliveryModes.has(value);

/** Rebuild the payload at the daemon, relay and SDK boundaries. */
export const sanitizeSkillUsageEvent = (
  event: SkillUsageEvent,
  input: Record<string, unknown>,
): SkillUsageProperties | null => {
  let scope: SkillUsageScope;
  if (event === 'agent_skill_usage' || event === 'agent_starter_skill') {
    const { agent } = input;
    if (typeof agent !== 'string' || !allowedAgents.has(agent)) return null;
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
    !validCount(assigned_count) ||
    !validCount(automatic_count) ||
    !validCount(selected_count) ||
    !validCount(on_demand_count)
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
