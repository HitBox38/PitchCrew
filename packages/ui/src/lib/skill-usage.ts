import type { Card, Role, Run, Skill } from '@pitchcrew/core';
import { filteredApplications, type InsightsFilter } from '@pitchcrew/core/insights';

interface SkillCount {
  id: string;
  name: string;
  assigned: number;
  delivered: number;
  automatic: number;
  selected: number;
  on_demand: number;
  agents: Map<string, number>;
  drafts: number;
}

export const skillUsage = (
  cards: readonly Card[],
  skills: readonly Pick<Skill, 'id' | 'name'>[],
  runs: readonly Run[],
  roles: readonly Pick<Role, 'id' | 'name'>[],
  filter: InsightsFilter = {},
  drafts: ReadonlyMap<string, number> = new Map(),
) => {
  const names = new Map(skills.map((skill) => [skill.id, skill.name]));
  const counts = new Map<string, SkillCount>();
  const roleNames = new Map(roles.map((role) => [role.id, role.name]));
  const countFor = (id: string) => {
    let skill = counts.get(id);
    if (!skill) {
      skill = {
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
      counts.set(id, skill);
    }
    return skill;
  };
  let tracked = 0;
  for (const id of drafts.keys()) countFor(id);
  // Application dates apply to packets. A turn has its own date and can have no job.
  const jobs = new Set(
    filteredApplications(cards, { tag: filter.tag })
      .filter((c) => !c.deletedAt)
      .map((c) => c.id),
  );
  const from = filter.from ? Date.parse(filter.from) : -Infinity;
  const to = filter.to ? Date.parse(filter.to) : Infinity;
  for (const run of runs) {
    if (!run.skillUsage || (run.cardId ? !jobs.has(run.cardId) : filter.tag)) continue;
    const started = Date.parse(run.startedAt);
    if (started < from || started > to) continue;
    tracked++;
    for (const { id, delivery } of run.skillUsage) {
      const skill = countFor(id);
      skill.assigned++;
      if (delivery !== 'available') {
        skill.delivered++;
        skill[delivery]++;
        skill.agents.set(run.roleId, (skill.agents.get(run.roleId) ?? 0) + 1);
      }
    }
  }
  if (!filter.tag && !filter.from && !filter.to) for (const { id } of skills) countFor(id);
  return {
    tracked,
    skills: [...counts.values()]
      .sort(
        (a, b) =>
          b.delivered - a.delivered ||
          b.assigned - a.assigned ||
          b.drafts - a.drafts ||
          a.name.localeCompare(b.name),
      )
      .map(({ agents, ...skill }) => ({
        ...skill,
        agents: [...agents]
          .map(([id, count]) => ({ name: roleNames.get(id) ?? id, count }))
          .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      })),
  };
};

export const skillAgents = (skill: ReturnType<typeof skillUsage>['skills'][number]) =>
  skill.agents.map(({ name, count }) => `${name} × ${count}`).join(' · ');
