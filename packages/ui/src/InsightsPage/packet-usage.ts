import type { Card, ProfileFile, Role, Run, Skill } from '@pitchcrew/core';
import { filteredApplications, type InsightsFilter } from '@pitchcrew/core/insights';
import { skillUsage } from '@/lib/skill-usage.ts';

/** Claims have no offset. Count only the first exact occurrence and merge overlapping spans. */
const coverage = (text: string | undefined, quotes: ReadonlySet<string>) => {
  if (!text) return null;
  const spans: [number, number][] = [];
  for (const quote of quotes) {
    if (!quote) continue;
    const start = text.indexOf(quote);
    if (start >= 0) spans.push([start, start + quote.length]);
  }
  let cursor = 0;
  let covered = 0;
  for (const [from, to] of spans.sort(([a], [b]) => a - b)) {
    covered += Math.max(0, to - Math.max(from, cursor));
    cursor = Math.max(cursor, to);
  }
  return covered / text.length;
};

export const packetUsage = (
  cards: readonly Card[],
  profile: readonly ProfileFile[],
  skills: readonly Pick<Skill, 'id' | 'name'>[],
  filter: InsightsFilter,
  runs: readonly Run[],
  roles: readonly Pick<Role, 'id' | 'name'>[],
) => {
  const contents = new Map(profile.map((file) => [file.name, file.content]));
  const sources = new Map(
    profile.map(({ name }) => [name, { cited: 0, quotes: new Set<string>() }]),
  );
  const drafts = new Map<string, number>();
  let packets = 0;
  for (const card of filteredApplications(cards, filter)) {
    if (!card.packet || card.deletedAt) continue;
    packets++;
    const cited = new Set<string>();
    for (const { source, quote } of card.packet.claims ?? []) {
      let note = sources.get(source);
      if (!note) sources.set(source, (note = { cited: 0, quotes: new Set<string>() }));
      if (!cited.has(source)) {
        note.cited++;
        cited.add(source);
      }
      note.quotes.add(quote);
    }
    for (const { id, delivery } of card.packetSkills ?? []) {
      if (delivery !== 'available') drafts.set(id, (drafts.get(id) ?? 0) + 1);
    }
  }
  const notes = Array.from(sources, ([name, { cited, quotes }]) => ({
    name,
    cited,
    coverage: coverage(contents.get(name), quotes),
  }));
  return {
    packets,
    ...skillUsage(cards, skills, runs, roles, filter, drafts),
    notes: notes.sort((a, b) => b.cited - a.cited || a.name.localeCompare(b.name)),
  };
};

export type PacketUsageReport = ReturnType<typeof packetUsage>;

export const quotedText = ({ coverage: ratio, cited }: PacketUsageReport['notes'][number]) => {
  if (ratio === null) return 'No current text to compare';
  if (!ratio && cited) return 'Quotes no longer match this note';
  const value = ratio * 100;
  const percent =
    value > 0 && value < 1 ? '<1' : value > 99 && value < 100 ? '>99' : Math.round(value);
  return `${percent}% of current text quoted`;
};

export const deliveryText = ({
  automatic,
  selected,
  on_demand,
  assigned,
  drafts,
}: PacketUsageReport['skills'][number]) => {
  const parts = [
    automatic && `${automatic} automatic`,
    selected && `${selected} selected`,
    on_demand && `${on_demand} on demand`,
  ].filter(Boolean);
  if (parts.length) return parts.join(' · ');
  if (assigned) return 'Available but never read';
  if (drafts) return 'No runs in this date range';
  return 'No recorded assignments';
};
