# Public website analytics

The public landing page at `pitch-crew.tomer-norman.dev` emits native `$pageview` events and SDK `$pageleave` events, alongside the existing `landing_page_viewed` and `landing_download_clicked` events. BFCache restores emit a new native pageview. Existing dashboards can retain their custom events; new website traffic charts must use only `$pageview` to avoid double counting. A download click is interest in a download, never proof of download completion or installation.

Website analytics is on by default when configured; a quiet footer control lets visitors opt out on that device and turn it back on. An empty/invalid token, Do Not Track, unavailable preference storage and a stored opt-out prevent capture. The permission is rechecked after dynamic SDK loading and immediately before every outgoing event. Each event has one delivery attempt. The website bypasses SDK retries because the SDK would resend the serialized event without rechecking consent. SDK failures cannot block downloads.

While enabled, PostHog stores a random anonymous website device ID and session state in local browser storage. This preserves returning-browser and session counts across page loads. Opt-out disables and clears SDK persistence. This is separate from app identity, with no person profiles, identification, fingerprinting, account linkage or cross-app IDs. Counts represent browsers/devices, not verified people. New instrumentation does not reinterpret or backfill historical memory-only visitor counts.

Every event passes an allowlist. The public host and path are fixed literals, `pitch-crew.tomer-norman.dev` and `/`; raw URLs, queries, fragments, referrers, campaign attribution, browser strings, geography and private content remain excluded. SDK-generated session, window and pageview IDs are retained for native session measurements. Only bounded numeric previous-page duration is allowed for pageleave. SDK referrer/campaign saving and debug logging are explicitly disabled.

Analytics requests omit cookies and the HTTP `Referer` header, including when the request goes through the first-party `/relay` path. The SDK uses keepalive fetch for small unload events such as `$pageleave`.

Next's documented `useReportWebVitals` reports LCP, CLS, INP and FCP through a stable callback. Only name and finite bounded numeric value are read from its callback; entries, DOM elements, attribution, navigation IDs and URLs never enter analytics. Each accepted value is emitted as `$web_vitals_<name>_value` on a native `$web_vitals` event. Millisecond metrics are bounded to 15 minutes; CLS is unitless. Metrics observed before capture is ready or while disabled are dropped, so dashboards describe observed consented samples rather than every visit. Browsers without a supported metric contribute no sample, and INP normally needs an interaction.

## Native configuration and dashboard publication

`posthog/web-analytics/resources.json` prepares a separate **Pitchcrew Website** dashboard, compatible saved insights and the native download conversion goal. Publish these after integrated checks, then select `renderer = landing` in [Web Analytics](https://eu.posthog.com/project/295060/web) and add `landing_download_clicked` as the conversion goal. The descriptor is a publication plan, not evidence of live creation. Filter every insight to the landing renderer so daemon UI events cannot enter website measurements.

Native attribution, geolocation, outbound-URL and URL-specific path/vital views are intentionally unavailable because their properties are removed. Use the saved insights for fixed-path numeric vitals and traffic. Native bounce should be treated as an approximation: the SDK's definition also relies on autocapture, while this implementation excludes arbitrary interaction autocapture. Pageleave is best effort on unload, so browser closure, blocking extensions and interrupted delivery can undercount duration samples. The dashboard avoids a headline bounce-rate chart and distinguishes measured pageleave duration from time-on-task.

No replay, heatmap, frustration capture or performance-autocapture setting is enabled by this feature. Separate feature work supplies those controls. No production test events were sent during implementation or activation.

## Live activation — October 12, 2026

The [Pitchcrew Website dashboard](https://eu.posthog.com/project/295060/dashboard/1018299) now has all nine reviewed native insights and a coverage banner. Its default window is seven days. Native duration formatting distinguishes seconds from milliseconds; CLS remains unitless. The complete initial inventory contained five dashboards and 25 saved insights, with no Website counterpart. Existing resources were preserved.

All nine queries passed validation before creation, then ran again through a fresh dashboard run. Eight results were zero-filled empty periods and the platform download breakdown returned an empty list. These are **no observed landing samples**, never a claim of zero usage or healthy performance. The instrumentation awaits release and real public landing captures. The mixed 12-column tile layout and dashboard filters were read back and verified.

The metrics are explicitly noncanonical. The coordinator's complete Data Catalog SQL read returned no rows; the native catalog tools and governed-metric creation remain blocked by `data_catalog:read` and `data_catalog:write` scopes. Native resource IDs, short IDs, layouts and verification evidence are recorded in `posthog/web-analytics/activation.json` without personal account metadata.

The native Web Analytics download goal still requires selecting `landing_download_clicked` in the Web Analytics UI. No exact goal-setting operation is exposed by this connection. Generic project `extra_settings` are untyped, so this workflow did not mutate them. Scope-gated marketing conversion-goal tools are a different surface and were not used as a substitute. No subscriptions, user email settings or AI-credit settings were changed.

References: [PostHog Web Analytics](https://posthog.com/docs/web-analytics/start-here), [session semantics](https://posthog.com/docs/data/sessions), [conversion goals](https://posthog.com/docs/web-analytics/conversion-goals), [bounce limitations](https://posthog.com/docs/web-analytics/dashboard), [Web Vitals](https://posthog.com/docs/web-analytics/web-vitals), [Next Web Vitals hook](https://nextjs.org/docs/app/api-reference/functions/use-report-web-vitals).
