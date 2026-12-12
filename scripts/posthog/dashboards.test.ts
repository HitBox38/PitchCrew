import assert from 'node:assert/strict';
import test from 'node:test';
import { toolFaultReasons, userToolOutcomes } from '../../packages/core/src/tool-failures.ts';
import mcp from '../../posthog/mcp-analytics/resources.json' with { type: 'json' };
import product from '../../posthog/product-analytics/resources.json' with { type: 'json' };
import web from '../../posthog/web-analytics/resources.json' with { type: 'json' };

test('MCP outcome groups match the gateway and retain low-volume flags without rates', () => {
  const quality = mcp.sql_insights.find((insight) => insight.key === 'tool-quality');
  assert.ok(quality);
  const { query, filters } = quality.query;
  for (const [alias, reasons] of [
    ['user_outcomes', userToolOutcomes],
    ['faults', toolFaultReasons],
  ] as const) {
    const line = query.split('\n').find((sql) => sql.includes(` AS ${alias}`));
    assert.ok(line);
    assert.deepEqual(
      line
        .match(/'[^']+'/g)
        ?.map((s) => s.slice(1, -1))
        .sort(),
      [...reasons].sort(),
    );
  }
  assert.match(query, /flagged - user_outcomes - missing_reason AS failures/);
  assert.match(query, /if\(calls >= 20, .*NULL\) AS failure_pct/);
  assert.match(query, /HAVING calls >= 20 OR flagged > 0/);
  assert.match(query, /\{filters\}/);
  assert.equal(filters.filterTestAccounts, true);
});

test('rolling product funnels keep entrants for at least their conversion window', () => {
  const funnels = product.insights.filter(({ query }) => query.kind === 'FunnelsQuery');
  assert.ok(funnels.length);
  for (const { key, query } of funnels) {
    const window = query.funnelsFilter;
    assert.ok(window);
    assert.equal(window.funnelWindowIntervalUnit, 'day');
    const days = /^-(\d+)d$/.exec(query.dateRange.date_from);
    assert.ok(days && Number(days[1]) >= window.funnelWindowInterval, key);
  }
});

test('website sample counts cover each measured property and exclude app traffic', () => {
  const samples = web.insights.find(({ id }) => id === 8192099);
  assert.ok(samples);
  const { source } = samples.query;
  assert.deepEqual(source.properties, [
    { key: 'renderer', type: 'event', operator: 'exact', value: ['landing'] },
  ]);
  const measured = web.insights.flatMap(({ query }) =>
    query.source.series.flatMap((s) => ('math_property' in s ? [[s.event, s.math_property]] : [])),
  );
  const counted = source.series.map((s) => {
    assert.equal(s.math, 'total');
    assert.ok('properties' in s);
    assert.equal(s.properties[0].operator, 'is_set');
    return [s.event, s.properties[0].key];
  });
  assert.deepEqual(counted.sort(), measured.sort());
});
