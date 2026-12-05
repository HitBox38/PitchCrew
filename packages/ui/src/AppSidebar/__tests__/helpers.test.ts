import { describe, expect, it } from 'vitest';
import { attentionItems } from '../../lib/attention.ts';
import { everyKind, everyKindRemote } from '../../lib/__tests__/attention-fixture.ts';
import { sidebarCounts } from '../helpers.ts';

describe('sidebar counts', () => {
  it('counts every attention item on Home and its own kinds on Crew, Profile and Skills', () => {
    const items = attentionItems(everyKind(), { remoteRequests: everyKindRemote });
    expect(items).toHaveLength(17);
    // Crew: instruction update and role and skill proposals; Profile: an update to review and
    // one to recover; Skills: one upstream update. Home counts all of them with the rest.
    expect(sidebarCounts(items)).toEqual({ home: 17, crew: 3, profile: 2, skills: 1 });
  });
});
