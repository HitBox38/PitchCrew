import type { Skill } from './skills.ts';

export const skillDeliveryModes = ['automatic', 'selected', 'on_demand', 'available'] as const;
export type SkillDeliveryMode = (typeof skillDeliveryModes)[number];

/** Higher values represent stronger delivery signals when combining duplicate or repaired records. */
export const skillDeliveryPriority: Record<SkillDeliveryMode, number> = {
  available: 0,
  automatic: 1,
  on_demand: 2,
  selected: 3,
};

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

/** Combines skill deliveries across a draft and its automatic layout correction. */
export const mergeSkillDeliveries = (
  previous: readonly SkillDelivery[],
  next: readonly SkillDelivery[],
): SkillDelivery[] => {
  const merged = new Map<string, SkillDeliveryMode>();
  for (const { id, delivery } of [...previous, ...next]) {
    const existing = merged.get(id);
    if (!existing || skillDeliveryPriority[delivery] > skillDeliveryPriority[existing])
      merged.set(id, delivery);
  }
  return Array.from(merged, ([id, delivery]) => ({ id, delivery }));
};
