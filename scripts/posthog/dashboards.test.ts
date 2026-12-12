import assert from 'node:assert/strict';
import test from 'node:test';
import { toolFaultReasons, userToolOutcomes } from '../../packages/core/src/tool-failures.ts';
import metrics from '../../posthog/application-metrics/resources.json' with { type: 'json' };
import mcp from '../../posthog/mcp-analytics/resources.json' with { type: 'json' };
import activation from '../../posthog/product-analytics/activation.json' with { type: 'json' };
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

test('app navigation tiles resolve to app-only queries with test accounts filtered', () => {
  const usage = activation.dashboards.find((board) => board.id === 999570);
  assert.ok(usage);
  for (const board of product.navigationDashboards) {
    for (const id of board.insightIds) {
      const query: { filterTestAccounts: boolean; properties?: unknown } | undefined =
        product.insights.find((i) => i.id === id)?.query ??
        usage.insights.find((i) => i.id === id)?.query.source;
      assert.ok(query, `Missing navigation insight ${id}`);
      assert.equal(query.filterTestAccounts, true);
      assert.deepEqual(query.properties, [
        { key: 'renderer', type: 'event', operator: 'exact', value: ['browser', 'electron'] },
      ]);
    }
  }
});

test('diagnostic drilldowns isolate unsuccessful operations and failed run modes', () => {
  for (const [event, key, values, dimension] of [
    [
      'api_request_finished',
      'result',
      ['http_error', 'network_error', 'invalid_response'],
      'operation',
    ],
    ['run_finished', 'outcome', ['failed'], 'mode'],
  ] as const) {
    const query = metrics.diagnostic_drilldowns.find(
      (d) => d.query.series[0].event === event,
    )?.query;
    assert.ok(query);
    assert.equal(query.filterTestAccounts, true);
    assert.deepEqual(query.properties, [{ key, type: 'event', operator: 'exact', value: values }]);
    assert.ok(query.breakdownFilter.breakdowns.some((b) => b.property === dimension));
  }
});

test('product funnel entry ranges are at least as long as their conversion windows', () => {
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
