import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSqlPlan, listSqlQueries } from './sql-library.ts';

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
