# Job discovery

Pitchcrew can watch public company job boards on Greenhouse, Ashby, Lever, Comeet and Workable. A scan reads each board you saved, keeps the postings that pass your filters and adds new ones to Pipeline as leads. Scout can run the same scan from chat or a routine when you give it permission. You can also add one job from its posting link.

## Add a source

Open **Settings > Job sources** and choose **Add source**.

1. Pick the provider.
2. Enter the company name. It becomes the company on each new card.
3. Enter the board name, or paste the company's public board link. The board name is the part after the provider's domain, for example `examplelabs` in `jobs.lever.co/examplelabs`. Comeet needs two values instead; see below.
4. Optionally set filters.
5. Choose **Test source** to see the first 25 matching postings and which ones are already on the board. Testing creates no cards and saves nothing.
6. Choose **Save source**.

Board names may contain letters, numbers, hyphens and underscores, up to 80 characters. Ashby board names may also hold single dots and spaces between those, such as `example.io` or `Northwind Labs`. A pasted Ashby link writes a space as `%20`; Pitchcrew turns that back into a space and rejects other escapes. The request sends the space as `%20` again. You can save up to 25 sources. Each provider and board name pair can be saved once. Pause a source to keep it without scanning it. Removing a source keeps the leads it found.

### Workable

The board name is the company's Workable account name. It is the part after `apply.workable.com/` in the jobs link, for example `examplelabs` in `apply.workable.com/examplelabs`. Pasting that link, a job link such as `apply.workable.com/examplelabs/j/3F2A1B0C9D`, or an older `examplelabs.workable.com` link fills it in. A short job link such as `apply.workable.com/j/3F2A1B0C9D` does not name the account, so open the company's jobs page instead.

### Comeet

A Comeet source needs the company UID and the careers token.

- **Company UID.** A short code with one dot, such as `A1.B2C`. It is in the company's Comeet jobs link, for example `comeet.com/jobs/examplelabs/A1.B2C`. Pasting that link, or a job link under it, fills in the UID.
- **Careers token.** Companies that show Comeet jobs on their own careers page load them with a public token. Open that careers page, view the page source and search for "token". It usually sits in an embedded Comeet link such as `comeet.co/jobs/{uid}/{position}/apply?token=...&embedded=true`. The token holds letters, numbers, hyphens or underscores, 8 to 128 characters.

Pasting that embedded link, or a Comeet careers API link (`comeet.co/careers-api/2.0/company/{uid}/positions?token=...`), into either field fills in both values. In an embedded link the first code after `/jobs/` is the company UID and the second is a position.

The token is public, not a password, but Pitchcrew still treats it with care. It is saved only in `job-sources.json`, returned only to the local UI session, and kept out of card provenance, board events, agent tool results and error messages. Posting URLs with a token query parameter, including encoded or differently capitalized names, are discarded; source-token echoes in posting text are redacted. A company can change its token; a scan then fails with "Comeet did not accept the company UID and token" until you paste the new one. Changing the token clears the old scan status so agents can test the updated source immediately.

## Add a job from a link

In **Add job**, paste a posting link in **Job post URL** and choose **Fetch from link**. Pitchcrew reads that one posting and fills in the available company, title, location, salary, link and description. Check the details, change anything you like, then choose **Add job**. Nothing is saved until you do. Saving waits until a fetch finishes. Editing the link cancels its lookup and clears its duplicate notices and provenance, so a delayed response cannot replace the new link. Edits you make to other fields while the fetch is pending are preserved when it finishes. If you fetch another job, missing fields clear unchanged values from the previous posting while retaining your manual edits.

The five saved-board providers support these link formats:

| Provider   | Link                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| Greenhouse | `boards.greenhouse.io/{board}/jobs/{id}` or `job-boards.greenhouse.io/{board}/jobs/{id}`                   |
| Greenhouse | `boards.greenhouse.io/embed/job_app?for={board}&token={id}` and `boards.greenhouse.io/{board}?gh_jid={id}` |
| Greenhouse | A company careers page with both `gh_jid={id}` and `for={board}` in the link                               |
| Ashby      | `jobs.ashbyhq.com/{board}/{id}`, with or without `/application`                                            |
| Lever      | `jobs.lever.co/{board}/{id}`, with or without `/apply`                                                     |
| Comeet     | `www.comeet.com/jobs/{company-name}/{company UID}/{title}/{position UID}`                                  |
| Comeet     | `www.comeet.co/jobs/{company UID}/{position UID}?token=...`, with or without `/apply`                      |
| Workable   | `apply.workable.com/{account}/j/{shortcode}`, with or without a trailing `/` or `/apply`                   |

These provider links must start with `https://` and contain no user information or explicit port. Repeated job or board identifiers and conflicting Greenhouse job IDs are rejected. Tracking parameters and fragments are ignored. An Ashby board name may hold dots, and spaces written as `%20`, such as `jobs.ashbyhq.com/Northwind%20Scientific/{id}`. Any other `%` escape, `..` segment or double slash is rejected, for every provider. Comeet company and position UIDs look like `A1.B2C`; an office-specific position link such as `A1.00D-B3.C4D` identifies the base posting `A1.00D`. Workable shortcodes are 8 to 12 uppercase letters and digits. A short Workable link such as `apply.workable.com/j/{shortcode}` does not name the account, so it is not recognized. A company careers page that only has `gh_jid` or `ashby_jid` does not name the board, so it is not recognized. Open the job on the provider's own page and paste that link. Greenhouse and Lever EU links are not supported yet.

Comeet's API needs the company's public careers token. Fetch from link first uses an embedded link's token or the saved source for that company UID. Without either, it reads the hosted posting page and extracts its public JSON company configuration, then calls the fixed careers API. A company careers URL ending in a Comeet position UID can also supply the public `COMEET.init` configuration, without a saved source. Configuration is parsed as JSON, never executed; conflicting company configurations are rejected. If the page is blocked or has no usable configuration, the error explains how to provide an embedded link, configure a source, or supply the complete original posting text. Tokens are used only for the lookup and never appear in results, cards or events.

Direct lookup also supports `jobs.smartrecruiters.com/{company}/{numeric ID}-{title}` through the fixed public Posting API. It attempts public HTTP(S) single-posting paths containing `/careers/`, `/career/`, `/positions/`, `/jobs/`, `/job/` or `/vacancies/`, plus careers-hosted `/o/{posting}` links such as Recruitee. These pages use the same bounded public reader as agent imports and must contain one complete schema.org `JobPosting` in JSON-LD or HTML microdata. This covers structured company careers pages, Teamtailor, Recruitee, Jobvite and SAP SuccessFactors pages without saving a new board source. The returned fields stay editable; a page may expose only a short description. Generic pages and SmartRecruiters have no five-provider discovery provenance.

LinkedIn links, careers indexes, company homepages and other unrecognized link formats switch immediately to **Ask Scout to add job**. A public posting that cannot be read or has missing, malformed or ambiguous structured data switches to the same Scout action after the lookup, retaining the form. Editing the link resets this fallback for the new URL. Clicking it creates a separate, unattached Scout conversation, sends a request to import the link as a lead, and opens that conversation. Scout checks for an existing job and asks for posting text if the page cannot be read. Setup guidance appears if no enabled Scout has job-discovery permission and an available runtime. This action does not enable permissions or register a past application; with **Already applied outside Pitchcrew** checked, fill in the application manually. Empty or invalid links cannot start a fetch or Scout request.

When a five-provider API lookup fails, the form says why and stays as it was, so you can retry or fill it in by hand.

The company comes from your saved job source for the same board, then from the provider (Greenhouse, Comeet and Workable name the company), and otherwise from the board name. If the job may already be on the board, the form lists the matching cards before you save. It uses the same duplicate check as scans, plus the company and title check used when you register an external application.

A job saved from one of the five provider links gets the same provenance as a discovered lead: provider, board name, job ID and first-seen time, with "link" as its source. Its job ID becomes the card's job identifier. Later scans of that board skip it. The card details show "Added from a Greenhouse link", with the provider's name. If you change the link after fetching, the job is saved without provenance, like a job you typed in. With **Already applied outside Pitchcrew** checked, the fetched job ID fills in the job identifier instead.

Agents with `discoverJobs` can use `pitchcrew_import_job_link` to add a public posting link directly as a lead or refresh an explicitly selected existing card. Supported boards use this same provider lookup; other public pages use the bounded HTML reader described below. See [Agents and routines](#agents-and-routines).

## Filters

Filters use case-insensitive keyword matching. Separate keywords with commas.

- **Title includes any of.** Keeps postings whose title contains at least one keyword. Empty keeps every title.
- **Title excludes.** Drops postings whose title contains any keyword.
- **Location includes any of.** Keeps postings whose location contains at least one keyword. Empty keeps every location.
- **Remote postings only.** Keeps postings the provider marks remote (Ashby `isRemote` or `workplaceType`, Lever `workplaceType`, Comeet `location.is_remote` or `workplace_type`, Workable `telecommuting` or `workplace`) or whose location contains the word "remote". Greenhouse has no remote field, so only the location text counts there.

Each list holds up to 20 keywords of up to 60 characters.

## Scan

Choose **Scan now** in Settings, or let an agent scan. A scan reads every enabled source and returns a summary:

- **New.** Postings added as lead cards.
- **Duplicate.** Postings already on the board.
- **Filtered.** Postings that did not pass the filters, or were missing a usable title or job ID.
- **Deferred.** New postings above the limit of 50 new leads per scan. The next scan adds them.
- **Failed sources.** Sources that could not be read, with the reason.

Each new card holds the company, title, location, salary when the provider publishes it, the posting URL, the plain-text description and the provider's job ID as the card's job identifier. It also records where it came from: provider, source ID and name, board name (the company UID for Comeet), job ID, first-seen time and the provider's publish time. Comeet publishes no posting date, so its last update time is recorded instead. The card details show "Found on" with the source and date.

### Duplicates

Pitchcrew compares every posting with every card on the board, in any state, including withdrawn and rejected cards. A posting is a duplicate when any of these match:

- the same provider, board name and job ID on a card created by discovery;
- the same canonical job URL (tracking parameters and fragments removed);
- the same job identifier on a card for the same company.

Dismiss a lead by moving it to withdrawn. Later scans skip it. Only one scan runs at a time, and the duplicate check and card creation happen in one board transaction.

## Agents and routines

The `discoverJobs` capability is off for every role, including the default Scout. Turn it on in the role's settings under **Role tools**. With it, the role gets three MCP tools:

| Tool                         | Purpose                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------- |
| `pitchcrew_list_job_sources` | Read saved sources: ID, name, provider, filters, enabled state, last scan     |
| `pitchcrew_scan_job_sources` | Scan enabled sources, or saved `sourceIds`, and return the summary            |
| `pitchcrew_import_job_link`  | Read one public posting `url` and add a lead, or refresh an explicit `cardId` |

The scan result includes each new lead's card ID, company, title, location, URL and a description excerpt of up to 1,500 characters. Agents cannot add, edit or remove sources or change filters. Scan input accepts only saved source IDs, never URLs. The daemon checks the capability, the role's enabled state and the run on every call, so turning the capability off stops the next call. Agent scans skip a source that was scanned successfully in the last 15 minutes.

For a single job, enable **Scan saved job sources and add or update jobs from links** under the agent's Role tools, then ask in chat, for example: "Add this job to my board: https://job-boards.greenhouse.io/northwindlabs/jobs/4010001001". To create a card, the tool takes `{ "url": "..." }`. To attach the link and refresh an existing card, it takes `{ "url": "...", "cardId": "existing-card-uuid" }`. The agent should use the existing card when asked to update it, rather than create another. It needs no saved source for browser imports; hosted Comeet API reads need the saved company's careers token. Embed Comeet tokens are used once and never saved.

Imports ignore saved-source filters and paused source settings because they target one requested posting. They never add or change a source. The result is `added` with the lead ID, company, title, location, URL and a description excerpt of up to 1,500 characters; `duplicate` with existing card IDs and statuses; `updated` with the existing card; `needs_details` with untrusted page text; or `unrecognized` / `failed` with a reason. Confirming an addition requires an `added` result. Unsupported sites, closed postings and provider errors create nothing. Duplicate checking uses the Add job checks, including the company/title match for manually tracked applications, against all current cards in any status. The final duplicate check and save are atomic, so concurrent imports cannot add the same posting twice. Duplicate cards stay unchanged.

Other public HTTP(S) posting pages are read without browser permissions, cookies, credentials, scripts or subresources. The reader allows standard ports only, checks every DNS answer and redirect for public addresses, pins each connection to a checked address, follows at most three redirects, and bounds the entire read to 20 seconds and 800 KB. It accepts HTML only. Redirects to recognized provider posting links switch to the fixed provider API lookup, keeping Comeet tokens out of saved URLs and events. A single schema.org `JobPosting` supplies automatic fields. Without complete structured data, `needs_details` returns up to 20,000 characters of untrusted page text; the agent reads that text and retries the same URL/card ID with `details` (company, title, description, optional location and salary). The retry reads the page again before saving. Do not invent missing facts. When the user sends a posting link to Scout, Scout opens it in the chat browser when browser tools are enabled, follows its browser mode's navigation flow (a user decision in Supervised; automatic for read-only HTTPS addresses on task sites the user allowed in Autonomous preparation, and on any public site in Accept edits, Auto and Full access), and inspects the loaded page. To save that posting, the agent passes `browserDigest` from the inspection, the current inspected URL and extracted `details` to `pitchcrew_import_job_link`. This path requires both `discoverJobs` and `computerUse`, rereads the current scoped browser page, checks its URL and digest, and rejects empty pages, open dialogs and manual takeover. It does not retry the HTML reader. Omitting `details` returns `needs_details` with bounded browser text without saving. Permission revocation, cancellation and existing-card source revisions are rechecked before saving; duplicate and refresh gates are shared with HTTP imports. Recognized provider browser imports retain provider identity and token-free hosted URLs. If an HTML read fails or requires JavaScript, Scout tries the browser before asking for pasted text. Sign-in and CAPTCHA require manual takeover only when encountered. Text is a fallback when browser access is unavailable or the posting remains unreadable. Generic pages save extracted plain-text details and the resolved URL rather than executable markup or provider provenance. Add job also uses this reader for structured public single-posting lookups; pages without usable structured data offer the explicit Scout chat handoff above. Plain text and inferred fields remain agent-only.

Browser inspection text is an accessibility tree used as evidence, not the job description format. Browser imports convert an agent-supplied excerpt of evidenced simple headings, paragraphs and bullet lists to readable plain text before saving. Quoted values are decoded without changing their wording. The inspected snapshot remains unchanged. Malformed or unsupported trees (including rich inline nodes that cannot be converted safely), unevidenced excerpts and oversized descriptions fail before saving; the agent must extract the complete original wording in readable form. Ordinary plain text and Markdown descriptions are unchanged, and provider/HTML imports do not use this conversion.

Existing saved descriptions are not rewritten on startup or while rendering. To recover a contaminated record, first preserve its original card events and the creating run/tool evidence, and compare a proposed readable version against every source heading, paragraph and list item, including the final section. Use the saved source rather than assuming the live posting is unchanged. Review the full diff, then use **Edit job** for that one record, or an explicitly targeted link refresh if a current posting is intended. These paths preserve history and enforce active-work, stale-write, uncertain-submission and approval-invalidation gates; a changed description requires a fresh brief and review. Do not update SQLite projections directly, rewrite historical events, run a workspace-wide token-stripping regex or silently reimport a duplicate.

Updates replace fetched company, title, URL and description, preserve an existing location/salary when the posting omits them, and retain status, tags, notes, lessons, tracking history and packet text. Changed source details clear stale fit, application brief, packet review and form assessments and reject unused export/browser approvals; the user must confirm a fresh brief before further drafting/review. Updates are blocked by owned workflow work, other attached runs and uncertain submissions, and recheck the source revision before commit. The updating chat may refresh its own attached card, but cannot target another card. Duplicate checks exclude the explicitly selected target; a match to another card returns a duplicate without changing either. A duplicate result alone never updates a card.

An imported card records the importing agent as the event actor. Supported-provider imports also use link provenance, so later scans skip them. Imports do not launch workflow runs, shortlist, export or submit. The daemon rechecks discovery permission, the enabled role, the live run and cancellation after fetching and immediately before saving. Turning off permission, stopping the run or shutting down prevents an in-flight import from committing.

The default Scout instructions say to scan when discovery is enabled, import a public posting link or refresh an explicitly selected card when asked, then give a short fit read for each new lead and notify you about strong matches. New leads stay leads until you shortlist them. New Scouts have browser tools enabled in supervised mode; discovery still requires enabling the job discovery capability. Existing workspaces keep their Scout instructions and permissions and can adopt the reviewed default instruction update in Crew. Enable browser tools for an existing Scout in Crew to use browser-backed imports. Shared chat instructions also describe the browser-first flow for existing and customized agents without granting permissions.

To scan on a schedule, enable `discoverJobs` for Scout and add a routine on `/routines`, for example "Scan my job sources and assess new leads" every four hours. Routines run only while the daemon is open; see [routines](routines.md). Each routine run is an ordinary Scout chat turn that calls the scan tool.

## Network and safety

The daemon is the only part that calls the providers. It uses five fixed endpoint templates:

| Provider   | Request                                                                                        |
| ---------- | ---------------------------------------------------------------------------------------------- |
| Greenhouse | `GET https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true`                     |
| Ashby      | `GET https://api.ashbyhq.com/posting-api/job-board/{board}?includeCompensation=true`           |
| Lever      | `GET https://api.lever.co/v0/postings/{board}?mode=json`                                       |
| Comeet     | `GET https://www.comeet.co/careers-api/2.0/company/{uid}/positions?details=true&token={token}` |
| Workable   | `GET https://apply.workable.com/api/v1/widget/accounts/{account}?details=true`                 |

- Only the validated board name, or the Comeet company UID and token, change. The daemon rebuilds the URL and rejects it unless the origin, path and query match the template exactly.
- Workable also has a newer jobs API, but it uses POST. Pitchcrew keeps to the GET widget API.

Greenhouse and Lever have a single-posting endpoint. For Ashby, Comeet and Workable, Pitchcrew reads the board endpoint above, built the same way as for a scan, and picks the posting by ID.

| Provider        | Request                                                                         |
| --------------- | ------------------------------------------------------------------------------- |
| Greenhouse      | `GET https://boards-api.greenhouse.io/v1/boards/{board}/jobs/{id}?content=true` |
| Lever           | `GET https://api.lever.co/v0/postings/{board}/{id}?mode=json`                   |
| SmartRecruiters | `GET https://api.smartrecruiters.com/v1/companies/{company}/postings/{id}`      |

- For a lookup, only the validated board name, job ID and, for Comeet, token change. Greenhouse job IDs are digits; Ashby and Lever job IDs are UUIDs. The same exact template check applies. Fixed API requests never follow response-controlled endpoints. SmartRecruiters validates its company identifier and numeric posting ID and caps the JSON response at 400 KB. Public-page lookups use the DNS-pinned reader and redirect checks described above, including for Comeet token discovery.
- Add job lookups have a 60-second overall deadline, including time queued behind a scan and any provider retry. External MCP `create_job` caps its lookup at 15 seconds. Ashby uses its public posting API with a five-second timeout per attempt and one retry for network errors, timeouts or HTTP 5xx responses.
- Requests are GET only, without credentials or cookies, and do not follow redirects.
- Each request sends the user agent `Pitchcrew/0.1.0 (local job discovery; read-only; +https://github.com/HitBox38/PitchCrew)`.
- Board requests have a 20-second timeout by default. A whole scan stops after three minutes and reports the remaining sources as failed.
- Responses must be JSON and at most 8 MB. Pitchcrew reads the first 2,000 postings per board.
- Requests to the same provider start at least one second apart. Different providers run in parallel. Queued requests stop immediately when the scan is cancelled or reaches its deadline.
- Link lookups share the same limits and spacing as scans. A lookup stops after one minute, including time spent waiting behind a running scan, or when you close the form.

Sources paused, removed or edited while a scan is fetching are skipped before any leads are saved. Agent discovery permission and the active run are rechecked after the fetch, immediately before recording leads, for both scans and single-link imports.

Descriptions are converted to plain text with a single pass over the markup. Bounded source markup is also retained for application-brief extraction so hiding evidence is not discarded before review; it is never rendered or supplied to drafting runs. Pitchcrew never renders or runs the HTML and never fetches links, images or other resources in it. Script, style, iframe and similar blocks are dropped with their contents, and link targets are discarded. Descriptions are capped at 20,000 characters. Job posts stay untrusted data for agents.

### Fields read

| Provider | Job ID      | Title   | Location                                                      | Posting URL                                                           | Description                                     | Date                         |
| -------- | ----------- | ------- | ------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------- | ---------------------------- |
| Comeet   | `uid`       | `name`  | `location.name`, or `city`, `state` and `country`             | `url_comeet_hosted_page`, `url_active_page`, then `url_detected_page` | `details` sections (`name`, `value`) by `order` | `time_updated`               |
| Workable | `shortcode` | `title` | `city`, `state` and `country`, plus visible `locations` items | `url`, then `shortlink`                                               | `description`, `requirements` and `benefits`    | `published_on`, `created_at` |

Comeet positions marked `is_internal` are skipped. Comeet lists a position published to several offices once per office, with IDs such as `A1.00D` and `A1.00D-B3.C4D`. Workable repeats a job once per location with the same `shortcode`. Pitchcrew merges each set into one posting and keeps the base ID even when only office copies remain. Hosted Comeet office links also use the base ID, so later scans keep the same application identity. If the preferred copy omits its description or date, another copy supplies it. Combined locations retain the card's 120-character limit. A posting link must be `http` or `https` with no user name or password; otherwise Pitchcrew uses the provider's hosted page (`apply.workable.com/{account}/j/{shortcode}/` for Workable, a `comeet.com/jobs/...` page built from the company UID and position UID for Comeet). Comeet links that point at the careers API are never used. Neither API publishes salary, so the salary stays empty.

The field mappings follow the official [Comeet position reference](https://developers.comeet.com/reference/retrieve-a-position-new) and [Workable public jobs reference](https://workable.readme.io/reference/jobs-1). Workable's documented `www.workable.com/api/accounts/{account}` endpoint redirects to the fixed widget endpoint above; Pitchcrew calls that destination directly to keep redirects disabled.

The Lever EU host (`api.eu.lever.co`), Greenhouse EU boards and other ATS providers are not supported yet.

## Storage and events

Sources live in `job-sources.json` in the data directory, written atomically with owner-only permissions. They are user settings, like `profile-sources.json`, and hold no credentials. A Comeet source adds a `token` field; files saved before Comeet and Workable load without changes. Only the local UI session can call the source routes (`GET`, `POST /api/job-sources`, `PUT` and `DELETE /api/job-sources/:id`, `POST /api/job-sources/preview` and `POST /api/job-sources/scan`) and the link lookup route, `POST /api/jobs/lookup`. A lookup takes `{ "url": "..." }` and returns `found` with the form values, optional five-provider provenance and possible duplicates, or `unrecognized` or `failed` with a reason. It creates nothing.

Discovered cards are ordinary board events. Event version 10 adds the card `discovery` provenance and the optional `discoverJobs` capability. Version 11 later added learning signals. New events use the current version (`currentEventVersion` in `packages/core/src/events.ts`); every earlier version remains decodable and replayable. Comeet and Workable add two `discovery.provider` values without a new event version: no stored event changes, and decoding never checked the provider. Jobs saved from a link reuse the version 10 `discovery` shape with `sourceId` set to `link` and the board name as `sourceName`, so they need no new event version. `POST /api/cards` accepts an optional `provenance` (provider, board name, job ID and publish time), checked against the same board name and job ID patterns.

## Browser extraction text and existing-record recovery

Browser inspection text is an accessibility snapshot used as source evidence, not a ready-to-save job description. Browser imports first convert supported snapshot nodes against the current inspected evidence. Unconverted browser descriptions, non-browser agent link details and external-agent creation reject recognizable snapshot syntax before any write (a `heading "About us" [level=2]` node or multiple paragraph/list/listitem node lines). The error asks for a readable retry that preserves the complete original wording and order, with headings on separate lines, blank lines between paragraphs and real bullets. Runtime and MCP tool instructions make that distinction explicit, including for customized Scout roles. This is a conservative validation guard, not a general accessibility-tree parser or a guarantee that an agent extracted every sentence. The guard does not rewrite descriptions, sanitize the renderer, or migrate existing records; the scoped browser converter is the only automatic conversion path. Manual entry and saved event decoding retain their existing contracts.

Browser `needs_details` returns all text supplied by the scoped inspection rather than clipping it again at 20,000 characters. Inspections still have their own bounds, and descriptions retain their 20,000-character validation limit. Agents must report incomplete or oversized postings instead of silently saving a shortened version.

In the investigated 0.17.0 incident, the creation event already contained structural text and later events retained it. The originating runtime transcript confirmed that Scout built `details.description` from a literal slice of inspected `page.text` and saved it with `browserDigest`. `inspectControls` produces that evidence using Playwright `ariaSnapshot()`; `browserJobDetails` previously accepted it with only string/length validation. `JobOverview` displays `card.description` as escaped, whitespace-preserving text. Comparing the live About role text with the saved description confirmed identical SHA-256 digests. This was browser ingestion, not a rendering conversion. Workspace-specific event IDs, original text and tool calls belong in a local evidence export rather than repository fixtures. Regression tests use a fictional posting.

Repair existing records individually:

1. Preserve the original description, creation event, source URL, and any surviving inspection/runtime evidence. Back up the workspace with the daemon stopped (or use a consistent SQLite backup); do not copy only the live database file without its WAL.
2. Prepare a readable replacement side by side with that evidence. Remove only verified structural labels and serialization quoting; retain every heading, sentence, bullet, punctuation mark and final section in order. Do not apply a regex cleanup across all saved jobs. If a node or quote is ambiguous, inspect the original source rather than guessing. A current posting may have changed, so record those differences separately instead of treating it as the historical posting.
3. Review the complete diff. Confirm every heading, paragraph and list item, including the opening header and final section. If original source HTML was not saved, historical extraction evidence alone cannot prove the website had no additional text outside the selected slice.
4. Once the job is idle, use **Edit job** to save the reviewed description on the existing job, or explicitly refresh that card through Scout with its `cardId` and fresh inspected evidence. Do not delete/recreate the job or edit projections/events directly. The normal edit/refresh flow preserves history and bookkeeping and invalidates stale brief/review/approval evidence; reconfirm the brief and review before using its packet again.

No existing workspace records are changed by this fix.

## Verification

Tests use recorded fictional responses for all five providers and a mocked fetch, with no network access. They cover the parsers (including missing optional fields and merged office copies), HTML conversion, filters, board name, company UID and token validation, URL construction, token redaction, loading older source files, size and timeout limits, rate limiting, duplicate handling including withdrawn cards, the per-scan cap, the HTTP session boundary, capability gating over the daemon and actual MCP stdio, a routine-started scan and event replay. Link tests cover recognition for each provider, including Ashby names with dots and `%20` spaces, Comeet hosted and embed links and Workable links, and rejected hosts, IDs, user info, ports, non-https links, percent escapes and path traversal; Comeet lookups with and without a saved source and with an embed token, with the token kept out of results, errors, cards and events; lookups from recorded single postings; size, timeout and cancellation; duplicate warnings; the HTTP session boundary; and that a saved fetched job stops a later scan from adding it again. Public prefill fixtures cover JSON-LD and scoped microdata, fixed SmartRecruiters requests, absent and ambiguous metadata, cancellation, duplicate warnings, the session boundary and saving without invented provenance. UI tests cover immediate and post-lookup Scout fallbacks, permission/runtime setup, stale links, double-clicks and retrying a failed prompt. Agent import tests cover all providers through the HTTP gateway, actual MCP stdio registration and calls, input validation, errors, cancellation and permission revocation during fetching, atomic duplicate checks, concurrent imports, source preservation, token redaction, agent event attribution and replay.

## Settings interactions

Job sources shows saved and watching counts, with a watch switch on each source. Edited drafts are protected when cancelling, switching editors or navigating. Source removal requires confirmation and explains that previously added jobs stay on the board.

## Contributor rules

**Job discovery.** Users save up to 25 public Greenhouse, Ashby, Lever, Comeet or Workable boards in Settings > Job sources (provider, validated board name, company name, enabled flag, title include/exclude, location include and remote-only filters). Comeet sources store the company UID as the board name plus a public careers token; each provider's identifiers have a strict pattern in core (Ashby board names also allow single inner dots and spaces, URL-encoded in the request), and older `job-sources.json` files load unchanged. The token is never put in card provenance, events, agent tool results or scan errors; token-bearing posting URLs are discarded and echoed source tokens are redacted from posting text. Sources live in `job-sources.json` in the data directory, outside events, and only user-session HTTP routes change them. The saved-board daemon fetcher calls only five fixed official GET endpoints rebuilt from the validated identifiers, without credentials or redirects, with 20-second timeouts, an 8 MB response cap, a three-minute scan deadline, one-second spacing per provider and a descriptive User-Agent. Comeet and Workable office copies merge into one posting within the card's 120-character location limit; Comeet uses the base position UID even if the response contains only office copies. Descriptions become plain text through a linear tag stripper; HTML is never rendered or executed and links are never followed. Test previews create nothing. Scans run one at a time and, in one board transaction, skip postings matching any existing card (any state, including withdrawn) by provider/board/job ID, canonical URL or same-company job identifier, then create up to 50 leads per scan with `discovery` provenance and the job ID as the tracking identifier. Optional `discoverJobs` defaults off everywhere, including Scout, and exposes `pitchcrew_list_job_sources`, `pitchcrew_scan_job_sources` and `pitchcrew_import_job_link`; agents scan only saved sources, cannot add/edit/remove sources or pass URLs to scans, skip sources scanned in the last 15 minutes, and the daemon rechecks the capability per call. Single-link agent imports use the bounded provider lookup for the five supported boards, or a generic public HTTP(S) HTML reader with standard ports, no credentials, scripts or subresources, public-only DNS answers and redirect checks, pinned connections, at most three redirects, a 20-second deadline and 800 KB limit. A single schema.org JobPosting supplies automatic details; otherwise needs_details returns bounded untrusted text for agent extraction and a retry with validated details. Generic cards save plain-text details and the resolved URL; provider cards retain link provenance. Imports ignore saved-source filters and create only leads with the agent as actor. An explicit cardId instead refreshes that existing card, scoped to the attached job when present, preserving status and user bookkeeping. Owned cards, other active attached runs, uncertain submissions and changed source revisions block refreshes. Source changes clear stale fit, brief, packet review and form assessments and invalidate unused export/browser approvals in the same transaction; packet text remains for reference. The importing chat may refresh its own attached card. After fetching, the daemon rechecks the run, enabled role, capability and cancellation before saving. Duplicate checks and insertion share one board transaction; any matching other card is left unchanged and returned by ID/status. Results distinguish added, updated, needs_details, duplicate, unrecognized and failed. Imports never launch agents, shortlist, export or submit, and do not change sources. Routines schedule Scout scans while the daemon is open. Add job also has **Fetch from link**, reused internally by external `create_job` calls: `recognizeJobLink` in `packages/core/src/job-link-recognition.ts` (re-exported by `job-links.ts`) reads provider, board name and job ID from https Greenhouse (`boards`/`job-boards.greenhouse.io/{board}/jobs/{id}`, embed `for`/`token`, `{board}?gh_jid`, or a company page with both `gh_jid` and `for`), Ashby (`jobs.ashbyhq.com/{board}/{uuid}[/application]`; only `%20` is allowed in the board segment and decodes to a space, checked by `ashbyBoardPattern`), Lever (`jobs.lever.co/{site}/{uuid}[/apply]`), Comeet (hosted `comeet.com/jobs/{name}/{companyUid}/{title}/{positionUid}`, or embed `comeet.co/jobs/{companyUid}/{positionUid}[/apply]?token=`) and Workable (`apply.workable.com/{account}/j/{SHORTCODE}[/apply]`) links with strict patterns; any other percent escape, dot segment or double slash is rejected, and anything else is a normal unrecognized result. `POST /api/jobs/lookup` (UI session only; external creation uses the same lookup service through its own write-gated bridge) uses fixed APIs or bounded public-page reads: `orchestrator/src/job-sources/lookup.ts` calls the fixed Greenhouse or Lever single-posting endpoint, or the provider's board endpoint through `sourceEndpoint` and picks the posting by ID, through the same fetch limits, User-Agent, status messages and provider spacing and the same parsers, and returns form values plus possible duplicates (discovery keys or the external-registration company/title check). It creates nothing. Comeet needs a token: the lookup uses the saved Comeet source for that company UID, or an embed link's token for that one lookup only; Fetch from link can also discover public JSON configuration from hosted Comeet pages and company careers pages ending in a position UID. Internal agent API imports still require an embedded or saved token; browser imports remain available. Tokens are redacted from errors and never appear in results, provenance or events. Saving sends optional validated `provenance` (no token field) to `POST /api/cards`, which records the version 10 `discovery` shape with `sourceId` `link` and the job ID as tracking identifier, so later scans skip it; no new event version. See [docs/job-discovery.md](job-discovery.md).
