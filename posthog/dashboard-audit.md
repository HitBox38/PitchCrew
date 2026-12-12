# Pitchcrew dashboard audit, 12 December 2026

The nine dashboards in EU project 295060 originally contained 74 insight tiles backed by 69 saved insights. Five insights appeared on both app dashboards. All ran successfully. The audit updated 29 saved insights in place, including 11 query changes, and added three charts. The October activation files describe the earlier setup.

## What changed

- [App overview](https://eu.posthog.com/project/295060/dashboard/999476) and [Usage](https://eu.posthog.com/project/295060/dashboard/999570) use the same app pageview and test-account filters. The visit-to-job funnel now takes entrants from 28 days so some have the full 14 days to create a job. Historical smoke traffic can still inflate device counts.
- [Adoption](https://eu.posthog.com/project/295060/dashboard/999571) distinguishes recurring readiness observations from first use. A workflow start records acceptance, even if execution later fails.
- [Workflow](https://eu.posthog.com/project/295060/dashboard/999572) uses a seven-day conversion window for seven days of entrants. Previously the chart dropped entrants before its 30-day window could elapse. Recent entries still have partial follow-up. [Activity across all cards](https://eu.posthog.com/project/295060/insights/koBhiZ61) includes work on older jobs. The device funnel can combine different jobs and miss exports when a renderer misses the one-minute buffer.
- [Diagnostics](https://eu.posthog.com/project/295060/dashboard/999694) keeps rate-limited renderer errors separate from [tool failures and agent reports](https://eu.posthog.com/project/295060/insights/CwQH2egM). Reports can overlap and agent claims are unverified. Startup charts and alert populations are unchanged.
- [AI and MCP](https://eu.posthog.com/project/295060/dashboard/1018318) shows CLI durations in seconds and gateway durations in milliseconds. The [tool table](https://eu.posthog.com/project/295060/insights/cUsgdtf4) uses the same date and test-account filters as native trends. It separates user outcomes and missing reasons, counts faults within failures, and ranks by counts. Flagged tools remain visible below 20 calls with a blank rate. Timings include every outcome.
- [Website](https://eu.posthog.com/project/295060/dashboard/1018299) now shows [sample counts](https://eu.posthog.com/project/295060/insights/wwlMJQtq) beside performance charts. The weekly window was empty while a 90-day query returned earlier observations. [Heatmaps](https://eu.posthog.com/project/295060/dashboard/1018295) had no rows in their fixed 30-day window. Missing traffic and missing capture cannot be distinguished from these charts alone.
- [Engineering](https://eu.posthog.com/project/295060/dashboard/1018325) describes optional scheduled imports and backfills. Queries retain their rolling seven-day window and Jerusalem week boundaries, independent of dashboard date filters.

## Review scope and follow-up

The live audit preceded PR #379. Merging the PR does not apply or roll back PostHog settings. The [product resources](product-analytics/resources.json) record the navigation dashboards and the three updated App overview queries. The [October snapshot](product-analytics/activation.json) holds the unchanged Usage queries by ID. The [engineering resources](engineering-analytics/resources.json) include the dashboard and insight descriptions.

The Diagnostics summaries kept their existing breakdowns by result and outcome. To investigate unsuccessful requests by operation or failed runs by mode, run either `diagnostic_drilldowns[].query` from the [application metrics](application-metrics/resources.json) with `query-trends`. Both queries were verified read-only. HTTP errors can include expected refusals. The successful-request latency chart excludes these observations.

The follow-up [collection table](https://eu.posthog.com/project/295060/insights/CPvxx2MV) appears on Website and Heatmaps. Website now uses each chart's default period so the 90-day table can sit alongside weekly trends. The landing code changes take effect on deployment.

## Verification

Read back all nine dashboards and ran every new or changed query. The MCP flagged total matched the reason breakdown and the sum of failures, user outcomes and missing reasons. The connection lacked Data Catalog read access, so these measures remain noncanonical. No events were generated, backfilled or deleted. Alert settings, subscription selections and collection preferences were unchanged.
