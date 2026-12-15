import type { Card, ProfileFile, Role, Run, Skill } from '@pitchcrew/core';
import { filteredApplications, type InsightsFilter } from '@pitchcrew/core/insights';
import { skillUsage } from '@/lib/skill-usage.ts';

/** Claims have no offset. Count only the first exact occurrence and merge overlapping spans. */
const coverage = (text: string | undefined, quotes: Set<string>) => {
  if (!text) return null;
  const spans: [number, number][] = [];
  for (const quote of quotes) {
    const start = text.indexOf(quote);
    if (start >= 0) spans.push([start, start + quote.length]);
  }
  let end = 0;
  let length = 0;
  for (const [from, to] of spans.sort(([a], [b]) => a - b)) {
    length += Math.max(0, to - Math.max(from, end));
    end = Math.max(end, to);
  }
  return length / text.length;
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
      const note = sources.get(source) ?? { cited: 0, quotes: new Set<string>() };
      if (!cited.has(source)) note.cited++;
      cited.add(source);
      note.quotes.add(quote);
      sources.set(source, note);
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
