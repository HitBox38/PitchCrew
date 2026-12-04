# Windows UI latency investigation

On 2026-11-29, navigating from Home to Chat in the installed Windows app left Home visible for more than 85 seconds. The daemon checked its blocked queue every second, repeatedly decoding run history. On a matched fictional workspace, the released build reproduced the wait twice. The patched build showed the requested chat transcript in 1.89–1.94 seconds, down from 80.8–83.4 seconds. The installed app ran Pitchcrew 0.28.0. The release comparison used commit `d71298e01a7ddd8231fa2c6361e308c3b50932cc`. [Implementation and verification](#verification-of-the-implementation)

The [second implementation and its measurements](#verification-of-the-second-implementation) cover the time to complete UI actions after the first patch.

## Installed app

Computer Use and Electron DevTools captured interactions in the running app. It began in Settings → Accounts with a role panel open and was returned there afterward. The UI showed 45 jobs and zero active slots. A read-only board query counted 68 queued tasks.

| Measurement                                   | Observed                                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Expand or collapse Jobs locally               | 80–112 ms                                                                                         |
| Click Chat                                    | Next paint at 168 ms. Home was still visible more than 85 s later.                                |
| Load the 547 kB ChatPage chunk                | 1.9 min total, including 34.04 s waiting and about 1.4 min downloading                            |
| Unchanged workspace poll, zero-body HTTP 304  | 0.73 ms queued, 15.43 s waiting, 1.78 ms downloading                                              |
| Installed daemon health, 52-byte response     | 8 of 10 completed. Median of completions 2,997 ms, maximum 7,563 ms. Two reached the 8 s timeout. |
| Independent loopback server, 52-byte response | 100 of 100 completed. Median 1.14 ms, maximum 66.49 ms.                                           |

Both loopback servers ran on the saturated host. Overall CPU usage was near 100%, with over 9 GiB of memory available. The installed daemon's bundled Node process spent about 99% of its sampled CPU time on its main thread. Host contention can increase elapsed time, but the independent control still served the same response size promptly. The 304 spent almost all its time waiting for the first byte. The chat click's next paint measured feedback on the old screen, well before its destination appeared. Windows denied access to live kernel stacks, so the installed trace cannot assign a specific fraction of either wait to the scheduler.

## What the scheduler reads

In 0.28.0, the one-second routine timer called `drainTasks`. For each qualifying follow-up, `cardBusyFor` called `runsForCard`, selected every run projection for the card and decoded its JSON, including frozen configuration and activity. It then filtered for running or controller-owned runs. Multiple tasks for a card repeated the read, and a paused queue could reach this check on every tick. [Scheduler timer](../packages/orchestrator/src/crew/routines/scheduler.ts) · [Queue checks](../packages/orchestrator/src/crew/tasks.ts) · [Board queries](../packages/board/src/board/runs.ts)

A read-only replay of the installed SQLite projections found that three queued follow-ups stopped at the check for a question addressed to their participant. The other 65 reached the busy check across 14 cards. Of those, 55 were in paused lanes and ten were in lanes with a question. One pass read and decoded **1,206 historical run projections totaling 55,131,591 bytes** across those checks. It took 1,026 ms elapsed and 687 ms of process CPU to find zero running rows. A probe using the existing status index returned zero running headers in 0.32–0.36 ms. That timing covers the persisted running rows only. The live controller map can also own a run whose stored status is terminal.

### Changing the queries

The isolated daemon ran the production scheduler through Node and `tsx` on fictional data matching the counts and projection sizes below. Each implementation ran for two warmup ticks and six measured ticks, with zero active runs and no writes. The rows show cumulative changes. The final combination used two additional SQLite indexes, one for parent fields and one for exact pending-question lookups. Its timings include the effects of those indexes.

| Scheduler implementation                                                                | Median tick elapsed | Median tick process CPU |
| --------------------------------------------------------------------------------------- | ------------------: | ----------------------: |
| Original                                                                                |            1,139 ms |                  813 ms |
| Check card ownership through the existing `activeRuns` query, filtered by card          |              594 ms |                  501 ms |
| Also look up the target conversation directly when checking permission                  |              428 ms |                  391 ms |
| Also read only the parent's role and status and test for a pending participant question |              341 ms |                  266 ms |
| Restore original queries on the warm fixture                                            |              885 ms |                  735 ms |

An external client called the real `/api/health` endpoint over one keep-alive connection for 15 seconds per implementation, waiting 35 ms after each completion. Narrower scheduler reads reduced the long waits and allowed more requests to complete. Restoring the original queries brought the long waits back. SQLite reported identical query plans for the original and restored implementations.

| Health response     | Original | Four narrower queries | Original restored |
| ------------------- | -------: | --------------------: | ----------------: |
| Median              |  2.16 ms |               1.46 ms |           1.73 ms |
| 95th percentile     | 1,317 ms |                306 ms |            976 ms |
| Maximum             | 1,610 ms |                577 ms |          1,056 ms |
| Completions in 15 s |       41 |                   219 |                54 |

All 27 assertions comparing the implementations passed. Cases covered controller changes without a database write, ordinary tasks blocked by another run, delegates in the same and other rounds, a run on another card, rollback and commit on a second connection, legacy and deleted conversations, and a pending question being answered.

### Reproducing the blocked queue

1. Start an isolated daemon with a fictional 45-card board. Seed 1,782 historical run projections totaling about 84 MB, with frozen configurations and activity. Leave zero runs active. Add 122 user-input records, six pending, and five queued chat requests.
2. Queue 68 card follow-ups with completed parents and no delegation rounds. Ensure three encounter pending questions for their exact participant. Distribute the other 65 over 14 cards, with 55 in paused lanes and ten blocked on a lane question. Check that one pass of the original busy check visits roughly 1,206 run projections including repeat visits.
3. Keep the normal one-second scheduler running. Send health requests and conditional workspace polls from a separate client. Record timeouts, response times, and daemon CPU over the same interval with each implementation. Use an independent loopback server returning the same response size as the health endpoint to check host contention.

## Renderer comparisons

With 45 fictional jobs and production UI assets, small conditional polls returned in 5.8–7.5 ms. Warm navigation took about 172 ms for Pipeline and 333 ms for Chat. Holding only a genuine 304 response open for 15,431 ms still let warm Pipeline paint in 150 ms and Chat on its first visit in 720 ms. The renderer can navigate with a poll in flight. In the installed app, the same daemon also had to serve route chunks and conversation history.

Replacing the dormant board menu controls in an experimental build reduced board-mount time. Each of the three runs displayed 35 cards and 1,890 DOM nodes. Restoring the original controls brought both timings back toward baseline.

| Warm navigation     | Original | Menu controls replaced | Original restored |
| ------------------- | -------: | ---------------------: | ----------------: |
| Settings → Pipeline |   158 ms |                 125 ms |            158 ms |
| Table → Board       |   146 ms |                 100 ms |            136 ms |

This identifies a secondary cost in Pipeline. It leaves the long waits on the health endpoint, unchanged poll and chat asset unexplained.

## Fixes selected after review

1. Replace the per-task card history read first. The existing `activeRuns` lookup includes both persisted running rows and rows owned by live controllers, even after their stored status changes. Keep the exception that admits a delegate when every active run on the card is a delegate in its round. Recheck ownership and queue state after awaited work. Existing tests cover controller-owned cleanup, insertion order and queue races. [Active run lookup](../packages/orchestrator/src/crew/queue/queries.ts) · [Queue ownership tests](../packages/orchestrator/test/queue-queries.test.ts) · [Queue race tests](../packages/orchestrator/test/queue-drain-races.test.ts)
2. Look up the target conversation by ID for permission checks. Preserve participant membership, denial for deleted conversations and the fallback for legacy role and crew chats. Use a typed parent lookup for admission callers that consume only `id`, `status` and `roleId`, and retain the full parent contract for other callers. Scope the pending-question existence query to the source thread and participant. Cursor's review confirmed this queue stops before `queueMayStart`, so a cache there would miss the measured work. [Conversation permissions](../packages/orchestrator/src/crew/conversations.ts) · [Parent lookup](../packages/orchestrator/src/crew/delegation-rounds.ts) · [Participant questions](../packages/orchestrator/src/crew/user-input/lifecycle.ts)
3. Verify the change with the one-second scheduler and normal workspace polling enabled. Keep fresh ETags after mutations, recovery of queued work and the same conversation history contract. Compare daemon CPU, first-byte and download time, timeouts, and time until the destination is usable under the same queue and run-history load. [Snapshot validator](../packages/orchestrator/src/crew/snapshot-revision.ts) · [Workspace synchronization](workspace-synchronization.md)
4. Reassess the renderer once the daemon responds promptly. Grok and Cursor reviewed the sidebar and lazy-route hypotheses. The installed request timings require an explanation that includes the daemon. Smaller route chunks or cheaper menu mounts may still improve cold Chat or warm Pipeline. Measure each change independently and preserve pointer, context-menu, keyboard and drag behavior. [Lazy routes](../packages/ui/src/router.ts) · [Board card menus](../packages/ui/src/ClayInterface/components/ClayDraggableJob.tsx)

## Verification of the implementation

The patched scheduler selected running rows through the status index and looked up live controller IDs by primary key. In the same blocked queue, 65 busy checks decoded zero historical runs, down from 1,206. Conversation membership, the parent's role and status, and pending participant questions used targeted lookups. A paused chat lane still checked for removed recipients and invalid continuations before skipping the queue-history scan. The scheduler kept its one-second interval and the renderer kept its normal workspace polling.

The Open and Closed grids each shared their dropdown and context-menu roots across the visible jobs. The ellipsis button remained on each card. The menu resolved actions for the selected job when opened. [Queue selectors](../packages/orchestrator/src/crew/queue/queries.ts) · [Chat queue](../packages/orchestrator/src/crew/conversation-queue.ts) · [Board menu implementation](../packages/ui/src/BoardPage/components/JobActionsMenu/index.tsx)

A fresh run against the actual release and patched source measured six scheduler passes per build after two warmups. Median elapsed time fell from 1,509 to 527 ms and median process CPU from 937 to 266 ms. Each build left the same 68 tasks queued and wrote zero events during the measured passes. In a separate 15-second health probe per build, the 95th percentile fell from 1,709 to 414 ms. The patched run still had a 4.97-second maximum during concurrent host work. These are daemon measurements on this Windows host.

### Time to usable content

Each timed block served the production UI from the real local daemon running under Node 24.20 and `tsx`. Each used a fresh browser profile and the same fictional board. Home was already loaded when the one-second scheduler began processing the blocked backlog. A trusted click opened an existing chat. The timing ended on the frame after the requested message appeared. Other destinations used the requested older message, a visible board card, the table's job control or Home's Needs you heading. The four blocks ran sequentially in release, patch, patch, release order. Per build, each destination had two first visits and six warm repetitions.

| Interaction                     | Release first visits | Patched first visits | Release warm median | Patched warm median |
| ------------------------------- | -------------------: | -------------------: | ------------------: | ------------------: |
| Home → existing chat transcript |          80.8–83.4 s |          1.89–1.94 s |            1,228 ms |              561 ms |
| Open older chat messages        |         735–1,322 ms |           472–587 ms |              903 ms |              352 ms |
| Chat → Pipeline cards           |          13.7–15.4 s |           483–551 ms |              432 ms |              378 ms |
| Switch Board → Table            |           270–279 ms |           255–327 ms |              207 ms |              220 ms |
| Switch Table → Board            |           344–361 ms |           217–244 ms |              323 ms |              227 ms |
| Pipeline → Home                 |           192–198 ms |           162–171 ms |              145 ms |              151 ms |

Across the same blocks, the 95th percentile for the external health probe fell from 2,022 ms (185 requests) to 441 ms (338). For the unchanged workspace poll it fell from 3,587 ms (90 responses) to 421 ms (121). All four blocks kept 68 tasks queued and the same event count. After the measurements, the first release fixture exceeded its shutdown deadline and the second reported a Fastify shutdown timeout. Both patched fixtures closed normally. The final comparison verified SHA-256 hashes for all touched production source files against the worktree.

The click measurements used headless Chromium with an observed idle frame interval of about 16.7 ms. A separate hidden Electron run had a one-second frame interval, so its click timings were excluded. Its patched Home heading appeared 7.58 seconds after launch. The release window exceeded a 180-second wait while another test process was active. That single cold-start comparison is sensitive to host load. The installed service and its workspace were left on 0.28.0.

## Second profiling pass

This pass started from the first fix at `e6349239`. The comparisons below used temporary prototypes, fictional data and the same Windows host. Each experiment isolated a different cost. The gains cannot be added together.

### Work that repeats every scheduler tick

On the 68-blocked-task fixture, one tick prepared 731 SQLite statements across eight distinct SQL strings. Five fixed reads accounted for 717 preparations. The runtime maintenance check also computed an authentication fingerprint 65 times. That computation includes environment sorting, hashing and a synchronous connection-settings revision check. A task only needs this fingerprint when a recent missing-authentication result could apply to the same runtime and model.

| Implementation                                         | Median tick | Median process CPU | Health p95 |
| ------------------------------------------------------ | ----------: | -----------------: | ---------: |
| First patch                                            |      559 ms |             280 ms |     260 ms |
| Reuse five prepared statements per database connection |      157 ms |             140 ms |      75 ms |
| Also skip irrelevant authentication fingerprints       |       56 ms |              46 ms |    3.94 ms |
| Restore the first-patch behavior                       |      440 ms |             265 ms |     254 ms |

Each arm measured seven warm ticks and a separate ten-second HTTP probe with the normal one-second scheduler. The maximum health waits were 491, 164, 67 and 502 ms, in table order. Health p99 was 63 ms with both changes. The shared host and the timing of a short probe relative to the one-second tick affect the percentiles. A separate experiment measured the authentication change alone. Median tick time was 333 ms initially, 196 ms with the guard and 241 ms after restoration.

Thirty-five differential checks covered authentication states, transaction visibility, changing bindings, controller ownership, schema invalidation and reopening a connection. The prototype bound fresh parameters and fetched fresh rows at every call. A further test exercised a credential save through a second instance of the real settings store in a temporary directory. With the fixture clock fixed and the original missing result still cached, the guard recognized the changed revision and immediately released the model. A second model remained free. The next authentication check ran again. This requires checking the full current key whenever a recent missing result for the runtime and model could match. [Runtime maintenance](../packages/orchestrator/src/runtime-maintenance/index.ts) · [Queue queries](../packages/orchestrator/src/crew/queue/queries.ts)

### Workspace refresh after a save

The generic UI action waits for an unconditional workspace refresh after a successful write. Each eligible queue in that refresh separately scans every chat request's deliveries. A fixture with 45 eligible queues and 640 requests ran the same scan 45 times, even though only 14 queues contained work to display. A prototype grouped the pending requests by their resolved lane once per projection and preserved their order. It reduced the scan count to one and the total prepared statements for the queue projection from 362 to 98.

With the scheduler held to isolate the read path, the real workspace HTTP 200 response fell from a median 492 to 169 ms across ten measurements per arm in original, prototype, prototype, original order. All measured responses had the same SHA-256 and size of 1,457,810 bytes. The queue projection alone fell from 347 to 64 ms. The installed board had 66 eligible queues and 640 requests in a read-only aggregate count. Grouping should be local to a single synchronous projection and retain root-run lane resolution, request filtering, ordering and the exclusions for deleted jobs and routine lanes. [Queue projection](../packages/orchestrator/src/crew/queue/projection.ts) · [Action refresh](../packages/ui/src/WorkspaceStore/actions.ts)

In the production renderer, a trusted click alternated a fictional job's weight between Neutral and Win. The median time to see the new selected weight and regain control fell from **1,271 to 909 ms**. The original ranged from 1,103 to 1,597 ms across six clicks, and the prototype from 806 to 1,006 ms across six. The write itself took about 2.5 ms to first byte in both arms. The subsequent workspace refresh took 501 and 196 ms to first byte. Each click appended one event, the database and UI agreed on each new value, and the sequence restored the original weight. Normal workspace polling stayed enabled and the scheduler was held in both arms.

Seven projection comparisons agreed, including equal-order requests, cancelled deliveries, originating requests, standalone conversations, rollback and an empty queue list. The eager prototype did one scan when the list was empty, where the baseline did zero. Build the grouping on the first eligible queue so an empty board keeps its fast path.

### Recent events repeat full records in compact responses

The compact card and run lists trim large fields. Recent card and run events in the same response still include them. In an aggregate read of the installed board's most recent 100 events, 25 run events contained 640,725 bytes of frozen configuration. A SQL projection dropping the configuration, activity, captured markup and description from the relevant _event copies_ reduced those serialized event records from 770,969 to 111,995 bytes.

A separate fixture added 12 fictional jobs through HTTP, each with 128 KiB of captured HTML and an 8 KiB description. Saving a weight and a lesson for each job produced 36 event copies of the source. An isolated card-event projection reduced the whole workspace response from 6,479,310 to 1,464,420 bytes. The other fields and event order matched, and the full card endpoint and all three persisted history records still held the original source. The installed sample contained no captured HTML in its recent card events. Its excess bytes were predominantly run configuration. A production change should specify which event fields compact consumers use, including packet revisions, activity labels and history navigation. [Workspace event projection](../packages/orchestrator/src/crew/workspace-projection.ts) · [Transcript job events](../packages/ui/src/ChatView/job-events.ts)

### Duplicate Markdown parsing and off-page date formatting

On a 50-message settled transcript, Streamdown 2.7.0 updated caret state after mount even in static mode. That update made each message execute the Markdown parse and transform twice. A guard for the static case reduced 100 executions to 50 and preserved the rendered markup. With the normal blocked scheduler running, median time to the older transcript page fell from 245 to 197 ms and back to the latest page from 255 to 210 ms, with eight trusted clicks per arm in each direction.

All 11 client-rendered mode-transition cases matched across the original and guarded library, including text appended while streaming and an unfinished fenced code block. A narrow fix can keep the streaming caret behavior and avoid retaining past message bodies in a cache. [App Markdown component](../packages/ui/src/ChatReferences/components/ReferenceMessage.tsx)

The Pipeline Table formats Updated dates before pagination. In the documented 2,500-job scale fixture, 2,000 matching closed jobs triggered 2,000 date formats for a 40-row page. Formatting the displayed page reduced the median Closed Board → Table click from 562 to 171 ms. The first two pages had identical visible dates and job IDs. Two clicks after restoration took 542 and 544 ms. An idle 30-second clock update also spent 348 ms formatting the unchanged dates, with a 385 ms frame gap in that observation. On the 45-job fixture, the 36 open jobs took about 7 ms to format. The archive measurement applies to large boards. [Table row model](../packages/ui/src/PipelineTable/helpers.ts) · [Board list scale fixture](board-list-performance.md)

## Verification of the second implementation

The control for this comparison was the first patched app at `b734b0bb`. Its production code is the same as `e6349239`. The new build reuses prepared SQLite statements on each connection and checks the full credential fingerprint whenever a fresh missing-authentication result could hold a task. It groups pending chat requests once per workspace projection, trims the copies of large records in recent workspace activity, skips the redundant caret update in settled Chat messages, and formats Pipeline dates after pagination.

### Time to usable content with the scheduler active

Each block started a new Node 24.20 daemon and a fresh headless Chromium profile with the production UI. The same fictional board contained 45 jobs, 1,782 historical runs, 256 conversations and 68 blocked tasks. Provider launches and authentication probes were disabled. Once Home was visible, the ordinary one-second scheduler ran alongside the UI's normal two-second polling. Navigation ended on the frame after the requested content appeared. A weight save ended when the newly selected value was visible and all other choices were enabled again. Each save also had to produce a successful write and an unconditional workspace response containing the new value.

Six blocks ran in first, second, second, first, first, second patch order. The first pair overlapped separate renderer profiling. The four subsequent blocks provide the comparison below. Each build contributed two first visits and six warm clicks per navigation, plus 12 measured saves after two practice saves in each block.

| Interaction                     | First patch, first visits | Second patch, first visits | First patch, warm median | Second patch, warm median |
| ------------------------------- | ------------------------: | -------------------------: | -----------------------: | ------------------------: |
| Home → existing chat transcript |            1,481–1,877 ms |             1,130–1,276 ms |                   611 ms |                    417 ms |
| Open older chat messages        |                347–583 ms |          278 ms both times |                   453 ms |                    243 ms |
| Chat → Pipeline cards           |                437–503 ms |                 525–576 ms |                   348 ms |                    341 ms |
| Switch Board → Table            |                234–291 ms |                 255–278 ms |                   209 ms |                    206 ms |
| Switch Table → Board            |                205–271 ms |                 220–232 ms |                   218 ms |                    212 ms |
| Pipeline → Home                 |                155–175 ms |                 166–201 ms |                   151 ms |                    140 ms |
| Change a job's weight           |                         — |                          — |                 1,736 ms |                  1,339 ms |

The workspace refresh after a save reached its first byte in 667 ms median on the first patch and 354 ms on the second. The weight update itself took 20 and 3 ms respectively to first byte. Each block appended exactly eight weight events, restored the original value, kept all 68 tasks queued with zero active, and closed normally. A save still took about 1.3 seconds, and the first visit to Pipeline was slower in both new-build blocks.

Across the four blocks, health p95 fell from 440 to 59 ms (331 and 461 requests), with maxima of 577 and 174 ms. The unchanged workspace request fell from 367 to 76 ms at p95 (121 and 142 HTTP 304s), with maxima of 436 and 133 ms. The excluded overlapping pair recorded a 35.8-second first visit to Chat on the first patch. Comparisons use the two independent, quieter first-patch visits above. All timings are host-local. The measured second-patch bundle matched the worktree's production assets. This verification used disposable boards.

### Work measured independently of the renderer

On the fictional board with 68 blocked tasks and zero running agents, the same scheduler was measured before the change, after it and with the control restored. The health probe ran for 12 seconds per build. Host load varied between the two control runs.

| Measurement                      | First patch | Second patch | First patch restored |
| -------------------------------- | ----------: | -----------: | -------------------: |
| Median scheduler tick            |      683 ms |       126 ms |               547 ms |
| Median process CPU per tick      |      266 ms |        62 ms |               251 ms |
| SQL statements prepared per tick |         731 |           14 |                  731 |
| Health p95                       |      886 ms |        32 ms |               379 ms |
| Longest health request           |    1,934 ms |        91 ms |               793 ms |
| Completed health requests        |          52 |          214 |                  135 |

The scheduler wrote zero events in every arm. On a separate fixture with 45 eligible queues, workspace refreshes scanned pending requests once, down from 45 times, and returned identical queue contents and order. With 12 recently imported jobs and 36 copies of their source in the event window, the HTTP response was 6,479,318 bytes before the change, 1,464,428 bytes after it and 6,479,318 bytes on restoration. A configured run in the same window produced 6,523,070, 1,464,468 and 6,523,070 bytes respectively. Full job details and stored event histories retained their original contents.

### Renderer measurements

Separate production-bundle runs held the scheduler to isolate the rendering changes. Across four Closed Board → Table clicks per build with 2,000 closed jobs, median time to usable rows fell from 773 to 280 ms. Time spent formatting dates fell from 462 to 9 ms, with 40 dates formatted per page. The first two pages retained the same job IDs, date labels and page controls. On the ordinary 36-open-job board, both builds formatted 36 dates and Table took 340 and 332 ms respectively.

On every one of eight interactions per build with a 50-message Chat page, Markdown parses fell from 100 to 50. All rendered message HTML matched. Clicks through to the latest page fell from 349 to 278 ms median, while opening the older page took 265 and 280 ms respectively. The parse count was repeatable even when a particular navigation showed little timing benefit.

The combined checks passed 75 unit and API tests and 17 Chromium tests across Chat references and Pipeline Table. They cover credential and environment changes, cross-connection reads, queue admission, full and compact snapshots, the Markdown caret when streaming starts or stops, and board selection and pagination.

The production Bun contract passed its SQLite, HTTP, snapshot, SSE, bounded Node worker and MCP checks. The longer `bun run test:bun` command reached its Vite development-server check and timed out in Fastify on this Windows host (`AVV_ERR_READY_TIMEOUT`). The first-patch control reproduced the same error. Instrumentation on that control showed the development daemon had become ready and entered shutdown while Vite was optimizing dependencies. The click measurements above used built production assets.

## Opening job details

On Windows, the original 0.28.1 build (`c0055b4e`) and the patched build each served their production UI through a real Node 24 daemon. Each block started from a copy of the same fictional database with 45 jobs, 1,800 completed runs, 100 consumed browser approvals with captured pages, and 30 rejected packet approvals with frozen PDFs. No provider ran. The one-second scheduler and the renderer's conditional polling were active.

Each fresh Chromium session opened a Pipeline card and then reopened it twice. For the refresh condition, pointer-down started an unconditional workspace GET before the click. The client consumed the response body. The timer ran from the click to the frame following the appearance of the posting text. In a second series, a hit test checked that both ends of the text were on screen and the sheet was at least 90% opaque. All 48 opens in that series met the visibility check on the same measured frame. Both series ran in original, patch, patch, original order.

| Median click to posting     | Samples per build | Original | Patched |
| --------------------------- | ----------------: | -------: | ------: |
| First open                  |                10 |   397 ms |  163 ms |
| First open during a refresh |                10 |   449 ms |  198 ms |
| Reopen                      |                20 |    82 ms |   91 ms |
| Reopen during a refresh     |                20 |   289 ms |  107 ms |

On a first open without a forced refresh, the posting request started 24 ms after the click on the patch, down from 328 ms. First-open JavaScript response bodies fell from 914,637 to 73,731 bytes. Under a refresh, the slowest of the ten patched first opens took 1,748 ms. The original maximum was 660 ms.

The workspace response fell from 11,762,883 to 2,615,365 bytes. In a separate probe of 16 rebuilds per version, median response time fell from 284 to 117 ms. A request for the same job issued 15 ms after the rebuild began fell from 208 to 70 ms. These figures describe the isolated fixture. The installed app continued to run its released build throughout.

## Third profiling pass: idle passes and repeated workspace work

The daemon ran a full scheduler pass every second, rebuilt the queue's lane state for each lane it checked, rebuilt every workspace section on each change and serialized each stream frame once per subscriber. The changes gate the pass on a revision and deadlines, memoize queue lane state per board change, cache workspace sections until an event of their kind is recorded, and assemble stream frames from shared section strings (see [workspace-synchronization.md](workspace-synchronization.md), [routines.md](routines.md) and [board-action-queue.md](board-action-queue.md)).

Each run used its own copy of a working board (about 2,200 runs, 770 chat requests and 127 queues) under Bun 1.4.4 in base, change, change, base order, with provider runtimes stubbed and child processes blocked. Each scenario ran for 100 seconds with 2-second conditional polls, the workspace stream, a sequential `/api/health` probe and an open-loop probe every 50 ms. In the action scenario, runs were held for 20 seconds and then failed. Figures are the two runs of each build.

| Measure                                                     |           Before |                  After |
| ----------------------------------------------------------- | ---------------: | ---------------------: |
| Blocked event loop, idle                                    |     23.5 / 20.7% |           0.10 / 0.08% |
| Blocked event loop, one reply streaming                     |     34.9 / 35.9% |           0.08 / 0.11% |
| Scheduler passes per 100 s, idle                            |        100 / 100 |                  3 / 3 |
| Workspace rebuilds while a reply streams (stream connected) |          41 / 41 | 1 / 1 (the first poll) |
| `/api/health` p95, sequential, idle to actions              |       144–443 ms |             0.5–0.8 ms |
| `/api/health` p95, open loop, during board actions          | 4,425 / 5,492 ms |           2.0 / 5.9 ms |
| Longest block in the 10 s after a board action              |   up to 8,094 ms |            88 / 103 ms |
| Delta reload after a board action, median by window         |     669–6,116 ms |              77–163 ms |
| Queue Stop on an active lane, p95                           | 1,470 / 1,542 ms |             78 / 81 ms |
| Move, p95                                                   |   749 / 1,135 ms |             50 / 66 ms |
| Full scheduler pass, warm median                            |     152 / 146 ms |             13 / 20 ms |
| Queue admission check for the newest lane, warm median      | 4,504 / 4,750 ms |            8.5 / 12 ms |
| Delta read after one job write, warm median                 |     256 / 263 ms |             77 / 92 ms |
| Stream frame after a job write                              |           696 KB |                  27 KB |
| Stream frame after a message                                |           696 KB |                 185 KB |

Health requests that overlapped a scheduler pass had a p95 below 50 ms in every scenario, with at most 15 such samples per run, except one 77 ms open-loop sample during a queue Stop. Requests outside passes had a p95 of 0.5–10.6 ms. The delta read after a job write still exceeds its 60 ms goal. Rebuilding the jobs section takes about 21 ms and the queue projection about 15 ms; the rest is the remaining sections, the copy of uncached fields and the delta. One of 32 board actions was followed by a 103 ms block. In a separate attributed run, the longest blocks after actions overlapped these workspace rebuilds.

Queue admission returned the same answer for every lane in both builds in three states. Workspace payloads matched field by field, except the data directory and the creation times of the events the daemon records at startup.

The action scenario could not send the planned five Evaluate fit and one Review packet per window: the board copy had four jobs that accepted Evaluate fit and one that accepted Review packet, and an action already pending on a job is rejected. Every run of both builds sent the same 16 actions: 4 Evaluate fit, 1 Review packet and 1 Draft in the first (cold) window, 6 Draft in the second and 4 Draft in the third. The open-loop probe records a missed send when the client process itself sends more than one 50 ms period late, so it measures load on the measuring machine rather than on the daemon. 26 of the 28 runs had none; one base run (frame publishes) and one changed run (board actions) had one each.

### After review

Cached sections and entity lists are now frozen when they are built (`crew/frozen.ts`). Each cached section is checked and rebuilt inside one SQLite read transaction. The transcript revision is read in the same transaction as the previews it labels. The scheduler also wakes when an authentication hold or a postponed routine's window ends, and checks as soon as it starts. Freezing walks each rebuilt value once without allocating. On the same board copy it added 1.5 ms to a 19 ms jobs rebuild, 0.9 ms to a 7 ms chat request rebuild, 0.2–0.3 ms to tasks, questions and message sections, and 0.9 ms to a full reload of the run list. It replaced a 7 ms copy of the run list on every run change. Under Bun, frozen arrays are slower to iterate. On these sections, serialization stayed within run-to-run noise, and the delta after one job write grew by about 1 ms (10.1 to 11.1 ms).

The scenarios ran again, alternating the build before these fixes with the build after them, with the first freeze walk (`Object.values`, about 1.75× the cost of the final walk).

| Measure                                             |  Before fixes |   After fixes |
| --------------------------------------------------- | ------------: | ------------: |
| Blocked event loop, idle                            |  0.46 / 0.08% |  0.10 / 0.16% |
| Blocked event loop, one reply streaming             |  0.08 / 0.09% |  0.09 / 0.13% |
| Blocked event loop, live run with writes            |  0.91 / 0.80% |  0.80 / 0.92% |
| `/api/health` p95, sequential, idle to actions      |    0.5–1.4 ms |    0.5–1.2 ms |
| `/api/health` p95, open loop, idle to actions       |    1.7–3.7 ms |    1.8–4.0 ms |
| Delta reload after a board action, median by window |     81–187 ms |     96–182 ms |
| Delta read after one job write, warm median         |    71 / 83 ms |    90 / 72 ms |
| Queue admission check for the newest lane           | 8.2 / 10.2 ms | 10.7 / 6.7 ms |

Queue admission answered identically on every lane in three states, and workspace payloads matched with the same two exceptions. With the first walk, queue Stop exceeded its 100 ms goal at p95 in four of eight runs (110–135 ms). In one interleaved block it measured 82–95 ms, against 74–86 ms for a build with freezing removed. With the final walk, Stop measured 72–91 ms at p95 against 74–98 ms before the fixes, over 3 and 8 runs. Two runs disturbed by other load on the machine (blocked 14–21%, with 12 and 25 missed client sends) were left out. The delta read after one job write still misses its 60 ms goal. The two builds' run-to-run spread is larger than their difference. It is left to a later change to the jobs section. The same applies to blocks after board actions. One of 32 actions was followed by a block over 100 ms in the first comparison. In the rerun, the longest block after an action reached 105–173 ms in three windows of each build.

## Fourth pass: job details from the saved card

The job sheet waited for its code and the posting before showing anything, and its dock waited for the application brief. It now renders the saved workspace card at once and only the posting text loads behind a skeleton; until the brief arrives, the dock and ledger take their step from the saved card (see [job-details.md](job-details.md)). Activity extracts each event's envelope fields in SQLite instead of decoding whole events in JavaScript, the job route no longer sends captured page markup, and a job write re-reads only the written jobs into the cached jobs section while the queue reads titles only for the lanes it shows (see [workspace-synchronization.md](workspace-synchronization.md)).

Each run used its own copy of a working board (58 jobs, about 35,600 events, 814 MB) with a Bun 1.4.4 daemon, provider runtimes stubbed, child processes blocked and non-loopback requests refused, in previous, change, change, previous order. The built UI ran in headless Chromium at 1440×900. An open was timed from the pointer-down on a Pipeline card to the frame, stamped after a double `requestAnimationFrame`, that showed the header, the dock's step, Scout's read where the job had one, and tags. The posting, the brief or both were held for 2 seconds. Cold opens used a fresh browser with every script requested after the board painted also held; warm opens followed a first visit to each job. Busy runs wrote a job every second. Each cell had 20 opens over the five largest jobs on the board and the job with the most events.

| Measure                                                 |                                   Before |                            After |
| ------------------------------------------------------- | ---------------------------------------: | -------------------------------: |
| Open to saved data painted, warm, p95 by cell           |                           2,095–4,235 ms |                         46–94 ms |
| Open to saved data painted, cold, p95 by cell           |                           2,270–4,368 ms | 136–188 ms idle; 183–282 ms busy |
| Open to saved data painted, cold, median by cell        |                           2,235–4,262 ms |                       109–140 ms |
| Posting arrival with the brief held, warm / cold median |                 129–130 / 2,206–2,251 ms |               63–77 / 142–224 ms |
| Brief arrival with the posting held, warm / cold median |             2,094–2,096 / 2,244–2,253 ms |               79–95 / 157–205 ms |
| Longest task in an open, warm / cold median             |                        63–70 / 97–129 ms |      none over 50 ms / 87–102 ms |
| Activity history over HTTP, median                      |                                 36–63 ms |                         23–42 ms |
| Activity history read, median, most events / largest    |                35–53 ms (decode and map) |                 20–26 / 26–31 ms |
| Job route over all 58 jobs                              | 2,884,536 bytes (136,070 of page markup) |      2,748,172 bytes (no markup) |
| Delta read after one job write, warm median / p95       |                       81–89 / 100–203 ms |                 48–53 / 55–61 ms |
| App first-load JavaScript, raw / gzip                   |                           1,190 / 406 KB |                   1,247 / 427 KB |

History entries matched the decoded history in every run. The opening rows come from two later runs, made after the style fixes below; the other rows come from the interleaved runs. The 60 ms goal for the delta read applies to the median, as in the third pass. The longest main-thread task during an open stands in for the sheet's render time, since production builds carry no React Profiler; it stayed under the 150 ms threshold set for a render change.

The first measurement of the change missed the 200 ms cold goal at p95 (227–325 ms in every cell). A trace with style invalidation tracking showed each open recalculating style for most of the page twice. Opening any dialog set the toast stack's inset as a custom property on the document element, which every element inherits, so about 7,400 elements restyled. Universal sibling selectors (`.detail-job > * + *`, `.a:empty ~ * .b`) put every element in Chrome's sibling invalidation set, so inserting the job's sidebar group restyled the subtrees of all its following siblings, about 5,900 elements. The inset now goes on the toast stack, the selectors use `:where(:not(:first-child))` or name the sibling, and `bun run lint` rejects universal sibling selectors. One recalculation of about 1,750 sidebar elements remains, from the sidebar's group and peer rules. The cold goal then held in every idle cell and in four of six busy cells, whose two misses (233 and 282 ms) were single opens during a job write; this remainder was accepted. A third run made while other work loaded the machine was slower in every cell, warm included (cold 208–248 ms, warm 68–108 ms at p95).

Reading the largest Activity history still loads each event's whole record, about 12 MB for 99 events, and takes 26–31 ms against a 25 ms goal; this was accepted. An index carrying the listed fields read it in 0.2 ms on a copy, at a one-time 2.1 s build and 4.2 MB, so it is left for a one-time storage migration with startup progress rather than normal startup.
