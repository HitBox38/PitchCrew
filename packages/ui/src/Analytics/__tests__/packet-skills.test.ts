import { baseSkills } from '@pitchcrew/core/base-skills';
import { expect, it } from 'vitest';
import { sanitizeEvent } from '../helpers.ts';
import { skillAgent, starterSkillNames } from '@pitchcrew/core/telemetry-skills';

it('reports only known roles or the custom group without skill or agent names', () => {
  const event = 'agent_starter_skill';
  expect(skillAgent('private-agent')).toBe('custom');
  const props = { starter: 'cover-letter', delivery: 'available' };
  for (const agent of ['scout', 'submitter', 'custom']) {
    expect(
      sanitizeEvent({
        event,
        properties: { ...props, agent, name: 'private', draft_kind: 'initial' },
      })?.properties,
    ).toEqual({ ...props, agent, $process_person_profile: false, $geoip_disable: true });
  }
  expect(sanitizeEvent({ event, properties: { ...props, agent: 'private-agent' } })).toBeNull();
  expect(
    sanitizeEvent({ event, properties: { ...props, agent: 'scout', starter: 'private' } }),
  ).toBeNull();
});

it('accepts only reviewed starter identifiers and delivery modes, even without diagnostics', () => {
  expect([...starterSkillNames].sort()).toEqual(baseSkills.map(({ name }) => name).sort());
  const event = 'packet_starter_skill';
  const properties = {
    draft_kind: 'revision',
    delivery: 'on_demand',
    profile: 'private.md',
    skillId: 'private',
    source: 'private URL',
    content: 'private',
    name: 'private',
    observed_at_ms: 1234,
  };
  for (const { name: starter } of baseSkills)
    expect(
      sanitizeEvent({ event, properties: { ...properties, starter } }, false)?.properties,
    ).toEqual({
      $process_person_profile: false,
      $geoip_disable: true,
      draft_kind: 'revision',
      starter,
      delivery: 'on_demand',
    });
  for (const patch of [{ starter: 'private' }, { delivery: 'private' }, { draft_kind: 'private' }])
    expect(
      sanitizeEvent({ event, properties: { ...properties, starter: 'unslop', ...patch } }),
    ).toBeNull();
});

it('validates the denominator and recomputes delivered totals without sending other fields', () => {
  const event = 'packet_skill_usage';
  const properties = {
    draft_kind: 'initial',
    assigned_count: 4,
    automatic_count: 1,
    on_demand_count: 1,
    selected_count: 1,
  };
  expect(
    sanitizeEvent({
      event,
      properties: { ...properties, delivered_count: 22, source: 'private.md', starter: 'unslop' },
    })?.properties,
  ).toEqual({
    ...properties,
    delivered_count: 3,
    $process_person_profile: false,
    $geoip_disable: true,
  });
  for (const assigned_count of [2, -1, 3.5, '4', NaN, 101])
    expect(sanitizeEvent({ event, properties: { ...properties, assigned_count } })).toBeNull();
});
