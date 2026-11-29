# Windows UI latency investigation

On 2026-11-29, navigating from Home to Chat in the installed Windows app left Home visible for more than 85 seconds. The daemon checked its blocked queue every second, repeatedly decoding run history. On a matched fictional workspace, the released build reproduced the wait twice. The patched build showed the requested chat transcript in 1.89–1.94 seconds, down from 80.8–83.4 seconds. The installed app ran Pitchcrew 0.28.0. The release comparison used commit `d71298e01a7ddd8231fa2c6361e308c3b50932cc`. [Implementation and verification](#verification-of-the-implementation)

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
