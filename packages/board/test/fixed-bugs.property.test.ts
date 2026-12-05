import { type Packet, type PacketArtifact, type Role } from '@pitchcrew/core';
import { expect, it } from 'vitest';
import fc from 'fast-check';
import { Board } from '../src/index.ts';
import { defaultRoles } from '../src/board/default-roles.ts';
import { digestArtifacts, digestPacket } from '../src/board/helpers.ts';

const word = fc.string({
  unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'),
  minLength: 1,
  maxLength: 12,
});

const grantOf = (grant: 'on' | 'off' | 'omit') =>
  grant === 'on' ? true : grant === 'off' ? false : undefined;

type GrantStep = { actor: 'system' | 'user'; grant: 'on' | 'off' | 'omit' };

const expectedGrant = (steps: GrantStep[], retired: boolean) => {
  const stored = grantOf(steps[steps.length - 1]!.grant);
  if (retired || stored === true) return stored;
  if (steps[0]!.actor !== 'system') return stored;
  let granted = false;
  for (const step of steps) {
    const value = grantOf(step.grant);
    if (granted && value === false) return stored;
    if (value === true) granted = true;
  }
  return true;
};

const template = defaultRoles('demo', true).find((role) => role.id === 'documenter')!;
const baseCapabilities = { ...template.capabilities! };
delete baseCapabilities.editProfile;

const savedGrant = (steps: GrantStep[], retired = false) => {
  const board = new Board(':memory:');
  try {
    const insert = board.db.prepare('INSERT INTO events(json) VALUES (?)');
    steps.forEach((step, index) => {
      const role: Role = {
        ...template,
        capabilities:
          step.grant === 'omit'
            ? baseCapabilities
            : { ...baseCapabilities, editProfile: step.grant === 'on' },
        ...(retired && index === steps.length - 1 ? { retiredAt: '2026-10-04T00:00:00.000Z' } : {}),
      };
      insert.run(
        JSON.stringify({
          id: index + 1,
          version: 36,
          kind: 'role',
          entityId: 'documenter',
          data: role,
          actor: step.actor,
          message: 'Existing role',
          createdAt: '2026-11-01T00:00:00Z',
        }),
      );
    });
    board.rebuild();
    board.seedRoles();
    const grant = board.get<Role>('role', 'documenter').capabilities?.editProfile;
    const saved = board.events().length;
    board.seedRoles();
    expect(board.events().length).toBe(saved);
    return grant;
  } finally {
    board.close();
  }
};

it('pins Documenter profile saving on histories the rule names', () => {
  expect(
    savedGrant([
      { actor: 'system', grant: 'on' },
      { actor: 'user', grant: 'off' },
    ]),
  ).toBe(false);
  expect(
    savedGrant([
      { actor: 'system', grant: 'off' },
      { actor: 'system', grant: 'off' },
    ]),
  ).toBe(true);
  expect(savedGrant([{ actor: 'user', grant: 'off' }])).toBe(false);
  expect(savedGrant([{ actor: 'user', grant: 'omit' }])).toBeUndefined();
});

it('turns profile saving on only when a seeded Documenter was never granted it', async () => {
  await fc.assert(
    fc.property(
      fc.array(
        fc.record({
          actor: fc.constantFrom('system' as const, 'user' as const),
          grant: fc.constantFrom('on' as const, 'off' as const, 'omit' as const),
        }),
        { minLength: 1, maxLength: 5 },
      ),
      fc.boolean(),
      (steps, retired) => {
        expect(savedGrant(steps, retired)).toBe(expectedGrant(steps, retired));
      },
    ),
    { numRuns: 20 },
  );
});

it('changes the export digest when the packet, card or artifact bytes change', async () => {
  await fc.assert(
    fc.property(word, word, (extra, other) => {
      fc.pre(extra !== other);
      const packet: Packet = {
        resume: 'Resume text',
        coverLetter: 'Letter text',
        formAnswers: 'Answers',
        note: '',
        claims: [{ claim: 'Built a queue', source: 'profile.md', quote: 'Built a queue' }],
      };
      const digest = digestPacket('card-1', packet);
      expect(digest).toMatch(/^[0-9a-f]{64}$/);
      expect(digest).toBe(digestPacket('card-1', { ...packet, claims: [...packet.claims] }));
      expect(digest).not.toBe(digestPacket('card-1', { ...packet, resume: packet.resume + extra }));
      expect(digest).not.toBe(
        digestPacket('card-1', { ...packet, coverLetter: packet.coverLetter + extra }),
      );
      expect(digest).not.toBe(
        digestPacket('card-1', { ...packet, formAnswers: packet.formAnswers + extra }),
      );
      expect(digest).not.toBe(digestPacket('card-1', { ...packet, note: extra }));
      expect(digest).not.toBe(
        digestPacket('card-1', {
          ...packet,
          claims: [{ ...packet.claims[0]!, quote: `${packet.claims[0]!.quote}${extra}` }],
        }),
      );
      expect(digest).not.toBe(digestPacket(`card-${extra}`, packet));
      const artifact = (bytes: string, name: PacketArtifact['name']): PacketArtifact => ({
        name,
        mimeType: 'application/pdf',
        digest: 'abc',
        bytes,
        source: name.startsWith('cover') ? 'coverLetter' : 'resume',
      });
      const left = artifact(extra, 'resume.pdf');
      const right = artifact(other, 'cover_letter.pdf');
      expect(digestArtifacts([left, right])).not.toBe(digestArtifacts([right, left]));
      expect(digestArtifacts([left])).not.toBe(
        digestArtifacts([{ ...left, bytes: `${left.bytes}x` }]),
      );
      expect(digestArtifacts([left])).toBe(digestArtifacts([{ ...left }]));
    }),
    { numRuns: 20 },
  );
});
