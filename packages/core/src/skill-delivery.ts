import type { Skill } from './skills.ts';

export const skillDeliveryModes = ['automatic', 'selected', 'on_demand', 'available'] as const;
export type SkillDeliveryMode = (typeof skillDeliveryModes)[number];

export interface SkillDelivery {
  id: string;
  delivery: SkillDeliveryMode;
}

/** Invalidate native sessions when instruction delivery changes, even for unchanged skills. */
export const skillDeliveryVersion = 2;

/** Saved skills predating delivery settings keep their original full inclusion. */
export const skillIncludedEveryRun = (skill: Pick<Skill, 'includeInEveryRun'>): boolean =>
  skill.includeInEveryRun !== false;

/** Only assigned snapshots supply content, including for explicitly selected skills. */
export const skillDelivery = (
  skills: readonly Skill[],
  selected: readonly Pick<Skill, 'id'>[] = [],
): { included: Skill[]; available: Skill[] } => {
  const chosen = new Set(selected.map((skill) => skill.id));
  const included: Skill[] = [];
  const available: Skill[] = [];
  const seen = new Set<string>();
  for (const skill of skills) {
    if (seen.has(skill.id)) continue;
    seen.add(skill.id);
    (skillIncludedEveryRun(skill) || chosen.has(skill.id) ? included : available).push(skill);
  }
  return { included, available };
};

/** Count each assigned skill once, even when an agent rereads its instructions. */
export const runSkillDelivery = (
  skills: readonly Skill[],
  reads: ReadonlySet<string>,
  selected: readonly Pick<Skill, 'id'>[] = [],
): SkillDelivery[] => {
  const { included, available } = skillDelivery(skills, selected);
  const chosen = new Set(selected.map((skill) => skill.id));
  return [
    ...included.map(({ id }): SkillDelivery => ({
      id,
      delivery: chosen.has(id) ? 'selected' : 'automatic',
    })),
    ...available.map(({ id }): SkillDelivery => ({
      id,
      delivery: reads.has(id) ? 'on_demand' : 'available',
    })),
  ];
};
