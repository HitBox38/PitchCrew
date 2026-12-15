import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baseSkills } from '../../packages/core/src/base-skills.ts';
import { defaultRoleIds } from '../../packages/core/src/states.ts';
import weekly from '../../posthog/scheduled-reports/skill-usage.json' with { type: 'json' };
import { buildSqlPlan, listSqlQueries } from './sql-library.ts';

test('the weekly email uses the all-agent query, counts unread separately and includes every starter', () => {
  const { source } = weekly.insight.query;
  assert.equal(source.filters.filterTestAccounts, true);
  assert.equal(source.filters.dateRange.date_from, '-7d');
  assert.equal(weekly.subscription.sendTestNow, false);
  assert.equal(weekly.subscription.frequency, 'weekly');
  const details = buildSqlPlan('agent_starter_skills').tool_input.query;
  const inner = details
    .split('\nORDER BY')[0]
    .replace('timestamp >= now() - INTERVAL 7 DAY AND timestamp < now()', '{filters}');
  assert.ok(source.query.includes(inner.replaceAll('\n', '\n    ')));
  assert.match(source.query, /countIf\(properties.delivery != 'available'\) AS uses_by_agent/);
  assert.match(source.query, /sum\(uses_by_agent\), NULL\) AS uses/);
  const catalog = baseSkills.map(({ name }) => `'${name}'`).sort();
  assert.deepEqual(
    source.query
      .match(/arrayJoin\(\[([^\]]+)\]/)?.[1]
      .split(', ')
      .sort(),
    catalog,
  );
  assert.deepEqual(
    details
      .match(/properties.starter IN \(([^)]+)\)/)?.[1]
      .split(', ')
      .sort(),
    catalog,
  );
  for (const query of [details, buildSqlPlan('agent_skill_usage').tool_input.query]) {
    assert.deepEqual(
      query
        .match(/properties.agent IN \(([^)]+)\)/)?.[1]
        .split(', ')
        .sort(),
      [...defaultRoleIds, 'custom'].map((id) => `'${id}'`).sort(),
    );
    assert.doesNotMatch(query, /packet_|profile|skill_name|role_id/);
  }
});

test('packet usage separates revisions and limits skill breakdowns to known starter names', () => {
  const drafts = buildSqlPlan('packet_skill_usage').tool_input.query;
  const starters = buildSqlPlan('packet_starter_skills').tool_input.query;
  for (const query of [drafts, starters]) {
    assert.match(query, /GROUP BY draft/);
    assert.doesNotMatch(query, /profile|quote|skill_id|skill_name/i);
  }
  assert.match(drafts, /selected_count\) > 0 OR toFloat\(properties.on_demand_count\) > 0/);
  assert.match(
    starters,
    /nullIf\(countIf\(properties.delivery IN \('on_demand', 'available'\)\), 0\)/,
  );
  const allowed = starters.match(/properties.starter IN \(([^)]+)\)/)?.[1];
  assert.deepEqual(allowed?.split(', ').sort(), baseSkills.map(({ name }) => `'${name}'`).sort());
});

test('arbitrary SQL, raw parameters, connection overrides and tokens are rejected', () => {
  assert.throws(() => buildSqlPlan('SELECT properties FROM events'));
  for (const name of [
    'query',
    'event',
    'connectionId',
    'sendRawQuery',
    'token',
    'after',
    'date_from',
  ])
    assert.throws(() => buildSqlPlan('action_mix', { [name]: 'private-value' }));
  for (const timezone of ['Europe/London', "UTC'); SELECT *", ''])
    assert.throws(() => buildSqlPlan('action_mix', { timezone }));
  for (const options of [null, [], 'private-value'])
    assert.throws(() => buildSqlPlan('action_mix', options));
});

test('every reviewed query bounds each events scan and exports no raw content or IDs', () => {
  for (const { key } of listSqlQueries()) {
    const query = buildSqlPlan(key).tool_input.query;
    assert.equal(
      (query.match(/FROM events/g) ?? []).length,
      (query.match(/timestamp >= now\(\) - INTERVAL 7 DAY AND timestamp < now\(\)/g) ?? []).length,
      key,
    );
    assert.match(query, /LIMIT 100$/);
    assert.doesNotMatch(
      query,
      /SELECT\s+\*|SELECT\s+properties\s|distinct_id|person_id|elements_chain|\$ai_input|\$ai_output|\$current_url|trace_id|logs\b|JOIN|;/i,
    );
    const outerSelect = query.slice(0, query.indexOf('FROM'));
    assert.doesNotMatch(
      outerSelect.replace('properties.mode AS mode', ''),
      /uuid|properties\.\w+(?:\s*,|\s+AS)/i,
      key,
    );
  }
});
