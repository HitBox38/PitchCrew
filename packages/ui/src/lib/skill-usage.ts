import type { Card, Role, Run, Skill } from '@pitchcrew/core';
import { filteredApplications, type InsightsFilter } from '@pitchcrew/core/insights';

export interface SkillUsageRow {
  id: string;
  name: string;
  assigned: number;
  delivered: number;
  automatic: number;
  selected: number;
  on_demand: number;
  drafts: number;
  agents: { name: string; count: number }[];
}

interface SkillAccumulator {
  id: string;
  name: string;
  assigned: number;
  delivered: number;
  automatic: number;
  selected: number;
  on_demand: number;
  drafts: number;
  agents: Map<string, number>;
}

const matchingRuns = (cards: readonly Card[], runs: readonly Run[], filter: InsightsFilter) => {
  const tag = filter.tag?.trim() || undefined;
  // Application dates apply to packets. A turn has its own date and can have no job.
  const jobs = new Set(
    filteredApplications(cards, { tag, includeSamples: filter.includeSamples })
      .filter((card) => !card.deletedAt)
      .map((card) => card.id),
  );
  const from = filter.from ? Date.parse(filter.from) : -Infinity;
  const to = filter.to ? Date.parse(filter.to) : Infinity;
  return runs.filter((run) => {
    if (!run.skillUsage) return false;
    if (run.cardId ? !jobs.has(run.cardId) : Boolean(tag)) return false;
    if (filter.from || filter.to) {
      const started = Date.parse(run.startedAt);
      if (!(started >= from && started <= to)) return false;
    }
    return true;
  });
};

const formatAgents = (
  agents: ReadonlyMap<string, number>,
  roles: readonly Pick<Role, 'id' | 'name'>[],
) => {
  const roleNames = new Map(roles.map((role) => [role.id, role.name]));
  return [...agents]
    .map(([id, count]) => ({ name: roleNames.get(id) ?? id, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
};

export const skillUsage = (
  cards: readonly Card[],
  skills: readonly Pick<Skill, 'id' | 'name'>[],
  runs: readonly Run[],
  roles: readonly Pick<Role, 'id' | 'name'>[],
  filter: InsightsFilter = {},
  drafts: ReadonlyMap<string, number> = new Map(),
): { tracked: number; skills: SkillUsageRow[] } => {
  const names = new Map(skills.map((skill) => [skill.id, skill.name]));
  const counts = new Map<string, SkillAccumulator>();
  const countFor = (id: string) => {
    let entry = counts.get(id);
    if (!entry) {
      entry = {
        id,
        name: names.get(id) ?? 'Removed skill',
        assigned: 0,
        delivered: 0,
        automatic: 0,
        selected: 0,
        on_demand: 0,
        drafts: drafts.get(id) ?? 0,
        agents: new Map(),
      };
      counts.set(id, entry);
    }
    return entry;
  };
  for (const id of drafts.keys()) countFor(id);
  const observed = matchingRuns(cards, runs, filter);
  for (const run of observed) {
    for (const { id, delivery } of run.skillUsage!) {
      const entry = countFor(id);
      entry.assigned++;
      if (delivery !== 'available') {
        entry.delivered++;
        entry[delivery]++;
        entry.agents.set(run.roleId, (entry.agents.get(run.roleId) ?? 0) + 1);
      }
    }
  }
  const filtered = Boolean(filter.tag?.trim() || filter.from || filter.to);
  if (!filtered) for (const { id } of skills) countFor(id);
  return {
    tracked: observed.length,
    skills: [...counts.values()]
      .sort(
        (a, b) =>
          b.delivered - a.delivered ||
          b.assigned - a.assigned ||
          b.drafts - a.drafts ||
          a.name.localeCompare(b.name),
      )
      .map(({ agents, ...entry }) => ({ ...entry, agents: formatAgents(agents, roles) })),
  };
};

/** Computes all-time delivery counts for a single skill without aggregating the whole library. */
export const skillUsageFor = (
  skillId: string,
  cards: readonly Card[],
  runs: readonly Run[],
  roles: readonly Pick<Role, 'id' | 'name'>[],
): Pick<SkillUsageRow, 'assigned' | 'delivered' | 'agents'> => {
  let assigned = 0;
  let delivered = 0;
  const agents = new Map<string, number>();
  for (const run of matchingRuns(cards, runs, {})) {
    const entry = run.skillUsage!.find((item) => item.id === skillId);
    if (!entry) continue;
    assigned++;
    if (entry.delivery !== 'available') {
      delivered++;
      agents.set(run.roleId, (agents.get(run.roleId) ?? 0) + 1);
    }
  }
  return { assigned, delivered, agents: formatAgents(agents, roles) };
};

export const skillAgents = (skill: Pick<SkillUsageRow, 'agents'>) =>
  skill.agents.map(({ name, count }) => `${name} × ${count}`).join(' · ');
