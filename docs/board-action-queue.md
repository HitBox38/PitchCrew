# Workspace and job queues

Implemented in the shared browser/Electron workspace. See [the scheduling decision](adr/0002-schedule-work-by-job.md) for its architectural rationale.

## Agreed scope

Users can request individual board actions across several jobs, such as evaluating fit on five leads. Each queue entry targets one action on one job. Users can also explicitly queue successive stages within a job, such as **Draft application → Review packet**, before the earlier stage has produced its result.

Use T3 Code's nightly chat queue as the interaction reference.

## Independent job queues

Each job has an independent queue, analogous to independent conversations in T3 Code. The same crew agent can execute separate runs for different jobs concurrently. An agent's identity and runtime configuration do not imply a single execution slot across the workspace. Crew's At work lens lists each agent's runs, waits, queued, held and failed requests only as a view over these job and conversation queues: it never orders work across jobs, and its only controls act on one job or conversation queue at a time ([ADR 0002](adr/0002-schedule-work-by-job.md)). Work whose agent cannot start it (paused, its runtime missing or signed out, or a board action on a runtime that cannot isolate application work) shows there as held, never in line for a slot, since dispatch holds such a queue with its reason when a slot frees.

The collection is the **job queue**; a request for one board action on that job is a **queued board action**.

Board actions and all conversations attached to the same job share one visible execution order. Separate conversation histories remain intact. Ordinary queued requests execute one at a time for that job, preventing conflicting work on its packet; different jobs can execute independently, including through the same crew agent. Crew follow-ups and managed reviews stay within their initiating action as described below.

## Workspace concurrency

The workspace has a user-configurable concurrency limit, defaulting to **5** slots. A slot is used by an active job, standalone conversation, or routine occurrence without a job. Additional eligible work waits for capacity. This limit applies regardless of which crew agents or runtimes execute the work.

Conversations with no attached job each have an independent **standalone conversation queue** and use the same concurrency pool. For example, four active jobs and one active Career Coach conversation use all five default slots. Conversations attached to a job use that job's queue instead of consuming a separate queue slot.

A managed deep resume review occupies one workspace slot across its drafting, review, correction and recheck stages, including temporary review subagents. Child work retains its existing separate concurrency limits. Workspace slots limit active jobs, standalone conversations and background routine occurrences, rather than individual CLI processes. Waiting for user input, failure and explicit Stop retain the queue behavior described elsewhere in this document.

## Waiting for user input

When a job needs a user answer, its queue pauses and the job releases its workspace concurrency slot. Other jobs can continue or start. The remaining requests for the waiting job stay pending until the user answers.

Answering makes the job eligible to resume without interrupting running jobs; it joins the workspace waiting line as described below.

An unanswered question parks its run as waiting. If the question is later cancelled, the affected waiting runs record the cancellation time as their finish time.

A [profile edit approval](profile-maintenance.md#direct-user-requests) from a job conversation parks the asking agent's turn without holding the job's lane. Job work such as a queued Writer revision can continue while the exact edit awaits the user's decision.

## Workspace queue and scheduling

The **workspace queue** orders eligible job queues and standalone conversation queues waiting for a free slot. By default, the longest-waiting eligible queue gets the next available slot. After an ordinary request finishes, a job or standalone conversation with more queued work rejoins the end of the waiting line. A job becoming eligible after a user answer also joins the waiting line; it does not interrupt running work.

A general workspace queue view lets the user change this order. If jobs A–E are running and F and G are waiting, moving G above F gives G the next available slot. Reordering waiting queues does not interrupt active requests.

The workspace queue orders work between jobs and standalone conversations. Each job queue separately orders the actions and attached chat requests within that job.

The general workspace queue view supports both levels: users reorder waiting jobs and standalone conversations at the top level, then expand an entry to inspect, reorder or remove its pending requests. Running requests are not moved by pending-work reordering. The same inner controls apply to standalone conversation queues.

## Queue page

The general workspace queue view lives on a dedicated **Queue** page under the sidebar's More menu. The app-bar queue indicator's popover (Open queue, View all) and Home's crew rail (Up next's Queue link and its "N more in Queue" and "Paused by you" rows) also open it. **Working now** has a compact heading and a text count of occupied workspace slots; the count opens a bounded capacity-settings popover with a recessed numeric input and an explicit Save limit action. Lowering the limit lets active work finish before new work starts. Background routines appear as a quiet count beneath the running cards.

Independent job and conversation queues appear side by side on softly raised clay cards, with each executing agent's identity and latest public activity. Job cards separate the company from the role title; running state uses a small agent activity dot instead of colored card-top strips or repeated Working labels. Runtime names remain available to screen readers. The card menu offers Pause/Resume queue and Stop current work, while Open stays in the footer beside the request disclosure. Activity links open the exact conversation and run. Managed review seat reservations hold their queue's slot but are excluded from executing-agent counts. Multiple agent runs within one queue still consume only one workspace slot.

**Up next** contains eligible queues in their saved priority order. **On hold** separates paused queues, unanswered questions and prerequisite problems; these queues release their slots. Both groups retain keyboard and drag ordering within their group, and expandable request lists retain editing, removal, recovery and per-job ordering. Running request lists start collapsed; pending lists start expanded. Answer opens the waiting request's conversation.

All queue cards share the same raised clay fill, softly rounded rims and depth in both themes. Pending request lists, pause/block explanations, ordering controls and empty states use recessed surfaces. Section headings use plain counts, and held states use their text label without a colored top strip. The persistent widget trigger stays quiet on the paper, with raised clay hover and open states.

Running and pending cards share company/role identity headers. Requests show assigned-agent avatars, display names and readable delivery states; their Edit message and Remove request actions live in a compact menu. Retry and Skip and continue remain visible on failed or paused deliveries. Inline editing focuses its field and returns focus to the request menu after saving or cancelling. Crew follow-ups use the same agent identities, readable task states and explicit recovery controls.

The app bar's queue widget remains available throughout the workspace, including when idle and while the sidebar is collapsed. It uses a fixed-size active/capacity summary and aggregate occupancy meter, with separate ochre on-hold and rose failed counts. Only queues whose work failed count as failed; interrupted and blocked queues count as on hold and show the same ochre bead as on the Queue page. The indicator and popover render a fixed number of capacity elements rather than one element per slot, so larger counts do not add rows or consume more chrome. Exact counts remain available in accessible text and the popover; the configured concurrency range remains 1-50. Existing work above a newly lowered limit remains explicit until it finishes, while the meter stays bounded. Phones show the same scalable summary in the drawer footer. Its keyboard-accessible popover shows exact working/free/capacity totals and a bounded occupancy meter, then separates Working now, Up next and On hold into labelled groups with plain counts and clay queue items. Queue identity buttons open the job details or conversation, and executing-agent rows link to the exact conversation and run. Ready items preview their next request, while held items show their reason and state. The background routine count remains visible outside the bounded scrolling list, and the footer links to the Queue page. It replaces the previous comma-separated running-agent ticker.

Routines without a job remain outside this view as specified below.

## Crew follow-ups

Agent-requested follow-ups needed to complete the current action remain grouped with that action and run before the job's next queued user request. Show them beneath the initiating action; there is no per-chain follow-up count limit. For example, corrections requested from Writer by Reviewer finish before the next queued user action begins.

A Writer follow-up requested while the packet is in review waits with a reason in Queue and leaves the job free to run a review. Saving blockers releases the revision with the saved feedback. If the packet passes, the revision is skipped and the conversation explains why. A draft queued before the job reached review is skipped at dispatch once the packet is in review.

The daemon compares an ordinary queued Writer workflow follow-up with the saved packet at enqueue time. If a different packet has since been saved, the follow-up is skipped even when the current job status allows revisions. The comparison uses the existing event order, so it also applies to follow-ups queued before this check was introduced. Review the current packet before requesting revisions based on Reviewer feedback for a superseded draft.

A correction explicitly requested in user chat keeps its saved instruction when the draft or its review status changes while queued. The job queue pauses and offers **Retry follow-up** to apply the saved correction to the current packet or **Skip and continue** to leave that packet in place.

Delegates of one [delegation round](delegation-rounds.md) run concurrently within the job's single slot, since they are chat turns that never write the packet; other work on the job still waits. The action is complete for workspace scheduling only after its related follow-up chain finishes. It retains the job's slot while that work is executing; waiting for user input, failure and explicit Stop retain the queue behavior described elsewhere in this document. Existing capability and prerequisite checks still govern each follow-up.

## Failed requests

A failed request pauses only its own job or standalone conversation queue and releases its workspace slot. The remaining requests stay saved. Other queues continue independently.

The failed entry offers **Retry** or **Skip and continue**. Codex gets one additional launch within the same run if the required Pitchcrew MCP handshake times out before the CLI emits any session or turn events. If that attempt fails, the queue pauses as usual. Continuing after a skip still checks the remaining requests' prerequisites and approval gates.

A skipped Writer follow-up records the reason and the queue continues. Identical workflow skips for the same job, initiating action, agent and conversation share a conversation notice across dispatch passes. If the job is stuck in Drafting with no active run before or during setup, the queue pauses so the user can move the job to Changes requested and retry. If another run starts drafting during setup, the pause explains that the user can retry after it finishes. A lead still waits for shortlisting. If the job is withdrawn during setup, the draft is recorded as skipped and the queue continues.

## Stop and resume

Explicitly stopping current work cancels that work and pauses its job or standalone conversation queue. Pending requests remain saved, and the queue releases its workspace slot. The user must choose **Resume** before it can dispatch more pending work. Other queues continue independently. Stop, run cancellation and Move read only the running, owned or controller-held runs they act on, never every run on the board.

**Interrupt and send** cancels only the current job or standalone conversation's active action and its related follow-ups, puts the new message next, and continues the remaining queue after that message's work finishes. It does not stop other jobs using the same crew agent. The replacement begins after the cancelled work has released its resources and a workspace slot is available. Its failure or unmet prerequisites follow the ordinary queue rules.

## Scheduled routines

Routine occurrences attached to a job enter that job's visible queue and follow its ordering, pauses and workspace concurrency rules.

Routines without an attached job stay outside the new queues and the workspace queue view, even when they have a conversation for their history. They remain managed by the existing scheduler, count against the same five-slot default concurrency limit, and wait for capacity before starting.

When a slot opens, eligible visible queued work takes priority over routine occurrences without a job. The scheduler starts those background routines when capacity remains after eligible queued work is served. Already-running routines finish normally. A sustained visible backlog can postpone background routines.

Admission computes each lane's pending requests and its pending-question hold once per board change (`crew/queue/state.ts`, keyed by the event cursor and `data_version`), then evaluates every lane ahead of the one asking live, since runtime availability, configuration and permissions can change without a board write. Each drain pass makes one conversation drain; a scheduler tick that finds a task drain already running hands the conversation drain to it. A missing lane row is recreated with requests in insertion order.

## Successive stages and prerequisites

Users may explicitly add a later-stage action before its prerequisites exist. For example, Review packet can be queued behind Draft application before a packet exists. The review waits for a successful draft, and its prerequisites are checked again before execution.

Queue a revision after its review. If a directly queued Writer revision reaches the front while its packet still needs review, Pitchcrew skips it with a message to run Review packet. This keeps later review requests available. If the preceding review passes, the pending revision is skipped.

Agent-invoked workflow follow-ups and workflow conversation requests also recheck the current extracted or confirmed brief before launch. Missing, unconfirmed or source-invalidated briefs hold the queued work with an actionable reason and release its slot; they do not become failed tasks. A held follow-up carries its own explanation so restarting it does not clear a separate queue reason. After the user confirms the brief, the scheduler reevaluates pending work through the ordinary dispatch checks.

When a queued first draft has no current extracted brief, the assigned agent first runs restricted source extraction within that request or follow-up. Successful extraction leaves the draft queued for the user to confirm the brief and shortlist the lead. A genuine extraction failure uses explicit Retry or Skip.

Required user confirmations and existing approval gates remain in force. If a prerequisite is missing at dispatch, including after a skipped failure or a subsequent job change, only that job's queue pauses and releases its slot. Keep the pending actions and show an actionable explanation, such as **Confirm updated brief**. The queue waits until the prerequisite is resolved.

Reordering must preserve a valid sequence of prerequisites. If no packet exists and a queued Draft application supplies it, dragging Review packet above that draft is rejected: the row animates back to its previous position and the saved order remains unchanged. Explain the unmet prerequisite. Validation accounts for prerequisites that earlier queued actions are expected to produce, allowing the explicitly supported Draft → Review sequence.

The return animation follows the app's reduced-motion policy. A later prerequisite change blocks the affected queue as described above; it does not cause a previously saved valid order to animate back.

## Duplicate board requests

When a board shortcut's identical action for a job is already queued or running, clicking that shortcut again opens the existing queue entry rather than adding a duplicate. The user can request another occurrence after the earlier action finishes. Repeated chat messages remain separate requests.

An explicit **Add action** control supports intentional repeated stages, including **Review → Draft corrections → Review**. The second Review is a distinct pending action, with the same prerequisite checks as any other stage. This distinguishes deliberate sequence construction from accidental repeated shortcut clicks.

## Inputs at execution

Pending actions use the current valid Profile, job context and packet when execution starts, matching existing run behavior. For example, Writer uses Profile edits saved while its action was waiting. Job-context confirmation and all other action prerequisites are rechecked before launch.

Record the input versions actually used when the run starts, so its results can be understood against those inputs. Pending work does not freeze enqueue-time copies of Profile or packet contents. Existing checks on changes during a running action remain in force.

Pending work also follows the current agent settings and applicable conversation overrides at execution, including runtime and model. For example, switching Scout from Codex to Claude changes the runtime used by its waiting work. Running work keeps its recorded configuration. Recheck current permissions before every launch.

## Persistence and restart recovery

Queue requests, their inner and workspace ordering, and pause states persist across reloads and daemon restarts. Previously paused queues remain paused.

After restart, eligible pending requests that never started resume automatically as slots become available. Requests interrupted during execution pause their own queue and require **Retry** or **Skip and continue**. Recovery does not silently repeat an interrupted request or continue its later queued actions. Waiting questions remain waiting for an answer, except for legacy [Submitter export ID questions](chat-redesign.md#structured-user-input) that the queue can resolve from the job or a later message.

## Browser sessions

Parallel jobs using the same agent have independent browser sessions/tabs while sharing that agent's existing saved login profile. Each job can browse independently without requiring a fresh sign-in merely because it is a different job.

Manual takeover applies to the selected job's browser tab. Browser action approvals, inspected forms and submission evidence remain scoped to the appropriate job and run. Shared logins do not merge browsing control or grant approval for another job's actions.

## Implementation and verification

`crew/queue/` owns admission, saved ordering, prerequisites and the compact queue projection. Launch reservations prevent asynchronous setup from overbooking capacity. Conversation dispatch and crew follow-ups share admission, and a follow-up chain keeps its initiating queue's slot until it completes, waits, fails or stops. Native chat continuity remains scoped by conversation and participant; isolated workflow and managed-review runs retain separate directories.

Event version 24 adds `work_queue` and `queue_settings`; existing events remain replayable. Queue HTTP mutations require the same local UI session, client header, Host and Origin checks as other user actions. `GET /api/queue` reads the view, `PUT /api/queue/settings` changes capacity, `POST /api/queue/actions` adds a board action, `PUT /api/queue/:id` controls a queue and `PUT /api/queue/requests/:id/order` changes inner order. Existing chat-request routes retain editing, removal and explicit recovery.

Deterministic HTTP tests exercise same-agent concurrency, job-wide serialization, global priority, questions releasing capacity, scoped Stop/Resume, failed follow-up recovery, prerequisite rejection, duplicates, explicit repeats and restart replay. Headless UI tests cover keyboard ordering, rejected-order rollback, repeated actions, capacity changes, parallel agent runs versus queue slots, reserved seats, background occupancy, ready/on-hold grouping, exact-run activity links, widget keyboard focus and narrow dark/reduced-motion layouts. Browser tests cover one shared persistent login context with independent job pages, manual leases and closure. Automated verification makes no live provider calls.

## Reference behavior

Source inspection of T3 Code nightly `v0.1.1-nightly.20261019.3373`, commit `300a35670abc0f73662e17c9ce909bcc106be70f`, confirms:

- A collapsible list shows queued messages and their count.
- Users can reorder pending messages by dragging a grip or using arrow keys.
- Users can edit or remove pending messages.
- An explicit Steer action promotes a queued message into an active run when supported.
- Delivery order uses saved queue positions, falling back to original order. Automatic delegated completion messages have priority over ordinary queued messages.

Sources: [queue controls](https://github.com/pingdotgg/t3code/blob/300a35670abc0f73662e17c9ce909bcc106be70f/apps/web/src/components/chat/QueuedRunsControl.tsx), [delivery ordering](https://github.com/pingdotgg/t3code/blob/300a35670abc0f73662e17c9ce909bcc106be70f/apps/server/src/orchestration-v2/QueuedRunOrder.ts).

T3's reference queue belongs to a conversation. Pitchcrew applies that interaction to each job's shared queue across its attached conversations, with independent queues for standalone conversations. Pitchcrew's explicit interruption behavior is scoped to that job or standalone conversation as described above.

## Contributor rules

Queue shows independent active jobs and conversations side by side, with individual executing agents and public activity links to exact runs. Running, ready and held cards share raised clay surfaces; request lists, reasons, ordering controls and empty states use recessed materials, while section counts stay plain. The page title row's slot fact ("N of M slots") opens the capacity-settings popover, sections are Working now, Up next and On hold (an empty section is one recessed line), and a request's menu also offers Make next; running-card menus hold Pause/Resume and Stop, with Open beside the footer request disclosure. The page and the app-bar queue indicator count workspace slots separately from agent runs; managed review seat reservations never count as executing agents, and background routines have a separate occupancy count. Ready work and work on hold have separate reorderable groups with expandable request controls; waiting questions release capacity and open their conversation through Answer. All card states share company/role headers; requests and follow-ups show agent avatars, display names and readable states. Request menus hold Edit/Remove, with explicit recovery controls and focus restoration after inline editing. The queue indicator popover groups working, ready and held queues (up to three rows each plus View all), opens individual jobs/conversations and links agent rows to exact runs; its background count stays visible outside the bounded scrolling list. See [docs/board-action-queue.md](board-action-queue.md).

**Workspace queue.** `/queue` lists running and waiting job/standalone conversation queues, reached from the sidebar's More menu, the app-bar queue indicator and Up next on Home's crew rail. Version 24 persists `work_queue` and `queue_settings` projections alongside action-bearing chat requests. The shared default-five limit counts jobs/conversations/background routines, including synchronous launch reservations, rather than CLI processes. Reorder waiting queues globally and pending requests within each queue; server prerequisite validation rejects invalid action ordering and Motion returns optimistic rows to their saved position. Board shortcuts deduplicate pending identical actions; Add action permits intentional repeats. A new board action, delegation or routine request takes its order from the order indexes (after every saved numeric order and legacy decimal-string order, which lane sorting reads as a number, never before now), and the daemon answers the board action before its drain starts. Failed work pauses its own queue for Retry/Skip; Stop pauses remaining work until Resume. Crew follow-ups remain part of their initiating action before the next user request, and managed deep reviews/subagents share one slot. Inputs and permissions are rechecked at execution; runs record Profile, context and packet versions. Browser jobs have separate page/session control with shared per-agent saved login contexts; takeover, approvals and action locks stay session-scoped. See [docs/board-action-queue.md](board-action-queue.md).

A reported runtime usage limit returns the affected task or message delivery to queued with no active run ID and pauses its queue with `pauseKind: limit`. Queue and message Resume reject while the effective assigned runtime is limited, preserving the original request rather than adding continuation requests. The scheduler releases only limit pauses after the known reset or after the user switches the assigned runtime; user Pause/Stop remains manual. The Queue card shows the effective runtime hold and the reset time when known. After resolving the account limit, Retry now in Queue or Settings > Runtimes clears the hold for that runtime and makes its queued work eligible again. Switch runtime edits a pinned chat override when one is effective. Workflow and default-runtime work opens role settings.
