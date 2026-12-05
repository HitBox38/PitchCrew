import { describe, expect, it } from 'vitest';
import { attentionItems, type AttentionItem } from '@/lib/attention.ts';
import { everyKind, everyKindRemote, now } from '@/lib/__tests__/attention-fixture.ts';
import { busySnapshot } from '@/lib/__tests__/busy-fixture.ts';
import {
  asDecision,
  deskEntries,
  foldLabel,
  foldTierOf,
  nextOpenKey,
  openRow,
  tierGroups,
} from '../helpers.ts';
import type { DeskRecord, DeskState } from '../types.ts';

const entry = (tier: AttentionItem['tier'], tone: AttentionItem['tone'] = 'ochre') => ({
  tier,
  tone,
});

describe('Needs you rows', () => {
  it('shows three entries per tier and folds the rest, except tier 1 and failed work', () => {
    const groups = tierGroups(attentionItems(busySnapshot()));
    expect(groups.map((group) => [group.tier, group.shown.length, group.folded.length])).toEqual([
      [1, 1, 0],
      [2, 4, 5],
      [4, 3, 5],
      [5, 2, 0],
    ]);
    // Corvid failed after the third entry and stays in view; the questions and a brief fold.
    expect(groups[1]!.shown.map((item) => item.key)).toEqual([
      'failure:job:keystone',
      'brief:quill-studio',
      'brief:harbor-health',
      'failure:job:corvid',
    ]);
    expect(foldLabel(groups[1]!.folded, now)).toBe('5 more · questions and job brief · oldest 1 d');
    expect(foldLabel(groups[2]!.folded, now)).toBe('5 more · tracking reviews · oldest 1 d');
    const urgent = tierGroups([1, 1, 1, 1, 1].map(() => entry(1)));
    expect(urgent[0]).toMatchObject({ tier: 1, folded: [] });
    expect(urgent[0]!.shown).toHaveLength(5);
  });
});

/** A record of `item` as the desk would make it, decided at `minutes` past the fixture's now. */
const recordOf = (item: AttentionItem, seq = 1, text = 'Decided'): DeskRecord => ({
  key: item.key,
  kind: item.kind,
  tier: item.tier,
  askedAt: item.askedAt,
  expiresAt: item.expiresAt,
  queueId: item.queueId,
  tone: item.tone,
  subject: item.key,
  label: item.kind,
  text,
  bead: 'primary',
  decidedAt: new Date(now + seq * 60_000).toISOString(),
  seq,
  calls: [],
  view: { item, data: everyKind() },
});
const closed: DeskState = { openKey: null, armedAt: 0, visited: new Set(), unfolded: new Set() };

describe('The desk', () => {
  const items = attentionItems(everyKind(), { remoteRequests: everyKindRemote });

  it('opens the most urgent row still waiting, never one whose call is running', () => {
    const [first, second] = items;
    const flights = { [first!.key]: { view: { item: first!, data: everyKind() }, count: 1 } };
    expect(nextOpenKey(deskEntries(items, {}, {}))).toBe(first!.key);
    expect(nextOpenKey(deskEntries(items, {}, flights))).toBe(second!.key);
    expect(nextOpenKey(deskEntries([], { [first!.key]: recordOf(first!) }, {}))).toBeNull();
  });

  it('opens a folded row’s fold first and remembers every row opened this visit', () => {
    const entries = deskEntries(attentionItems(busySnapshot()), {}, {});
    const folded = tierGroups(entries).find((group) => group.folded.length)!;
    const key = folded.folded[0]!.key;
    expect(foldTierOf(entries, key)).toBe(folded.tier);
    expect(foldTierOf(entries, entries[0]!.key)).toBeNull();
    const opened = openRow(closed, key, entries, 1234);
    expect(opened).toMatchObject({ openKey: key, armedAt: 1234 });
    expect([...opened.visited]).toEqual([key]);
    expect([...opened.unfolded]).toEqual([folded.tier]);
    const again = openRow(opened, entries[0]!.key, entries, 2000);
    expect([...again.visited]).toEqual([key, entries[0]!.key]);
    expect(openRow(again, null, entries, 3000)).toMatchObject({ openKey: null, armedAt: 3000 });
  });

  it('adapts packets and briefs to the shape Decisions reads', () => {
    const packet = items.find((item) => item.kind === 'packet')!;
    expect(asDecision(packet)).toEqual({
      id: 'packet-1',
      kind: 'packet',
      cardId: 'juniper',
      roleId: null,
      threadId: null,
      detail: '',
      createdAt: packet.askedAt,
      stage: 'approve',
    });
    const brief = items.find((item) => item.kind === 'brief')!;
    expect(asDecision(brief)).toMatchObject({ id: 'brief-quill', kind: 'brief', cardId: 'quill' });
  });
});
