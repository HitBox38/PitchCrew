# Board card actions

Board card actions are available on Pipeline by right-clicking or long-pressing a job card, or from its three-dot button, in the Open and Closed views. Both menus share the same actions, restrictions and confirmations.

In Pipeline's Table mode a row opens job details (its company button, or Enter on it); it has no card menu, drag or Move to…, so status moves stay in Board mode and job details. The table's bulk Evaluate fit queues the same board action the single Evaluate fit shortcut does, and both report a missing Scout seat, runtime or profile notes in the same words ([Pipeline](board.md)).

## Access and movement

The shadcn/Base UI Context Menu opens at the pointer, supports keyboard navigation and Escape, and shares the app’s clay surfaces and reduced-motion transitions. Dismissing it returns focus to the card; status changes and deletion retain the board-owned focus handoff. Right-click never starts dragging or opens job details.

The three-dot actions menu replaces the six-dot drag handle in the same position. Whole-card mouse dragging remains available. Touch and keyboard users change status through **Move to…**, which lists individual statuses. On the clay pipeline the trigger sits in the card’s corner and appears on hover or focus (always on touch screens) while the card lifts slightly; Closed-view cards share one animated surface with their trigger, so it follows their hover lift and tilt. Drag transforms remain on the outer wrapper. Touch gestures scroll the board rather than starting a card drag.

Status changes and crew launches show the job's progress label on the card's status line immediately on click, even on a job whose line otherwise names a decision waiting on the user, shared with job details; a pressed sheet control spins beside its own label, and only its alternatives (other outcomes or resolutions of the same decision) wait for it. Other actions on this job and on every other job stay available, including menus, crew actions and drag; only workspace-wide calls (such as editing or deleting a job) lock the board. The label lasts through the authoritative snapshot refresh and hands off to queued, starting or running. Reserved startup hands off to running activity; queued and held requests use resting indicators. Failed requests clear their indicator and restore the existing status/focus recovery. Overlapping moves on different cards each keep their own preview (a second move of one card replaces its preview), and focus returns once, after every move has settled, to the job moved last, whose page is revealed first.

Manual status changes record local bookkeeping. They do not start agents, export packets or submit applications. Existing status restrictions and approval invalidation still apply.

## Common actions

Open and Closed each share a context menu and a three-dot menu among their visible cards. Opening a menu resolves the selected card's current actions. The three-dot button stays on each card so it can receive keyboard focus and anchor its menu.

- **Open details**.
- **Move to…**.
- **Copy job posting link**, available when the job has a URL.
- **Delete job…**, separated at the bottom and requiring confirmation.

Deletion uses the existing job deletion behavior: remove the card from the board, retain stored history and exported files, cancel queued requests and follow-ups and pause attached routines. There is no Trash or user-facing restore action. The confirmation dialog explains these consequences and initially focuses **Keep job**. **Mark withdrawn** is the alternative for a job the user may want to revisit.

## Status shortcuts

Show shortcuts relevant to the current status rather than every action on every card:

- New leads: **Shortlist** and **Mark withdrawn**.
- Other jobs before applying: **Mark submitted** and **Mark withdrawn**.
- Jobs after applying: record screening, interviewing, an offer, rejection or no response; **Mark withdrawn**.
- Closed jobs: reopen through **Move to…**.

**Mark withdrawn** moves the job to Closed and preserves its history. It does not notify the employer.

Menu status changes keep the user's current Open or Closed view and show a confirmation toast. A card that leaves the current view disappears from that list. Reopening from Closed also leaves the user in Closed. Dragging retains its existing behavior of following the card to its destination.

## Crew shortcuts

Show the relevant existing workflow action for the job's stage:

- **Evaluate fit** for a new lead.
- **Draft application** for a shortlisted job or requested changes.
- **Review packet** at the review stage.
- **Cancel run** while an agent is working.

Required brief confirmations and approval steps retain their existing flows. If a brief needs preparation or confirmation, a crew shortcut opens job details rather than starting work. Crew actions enter the shared job queue. A duplicate shortcut opens its pending entry, and an identical crew action sent again before the board refreshes gets the existing request back from the daemon; work for another job does not disable the same agent. Disabled actions explain missing agents, runtimes, profile notes or packets. The Queue page supports future stages and intentional repeats. Status changes and deletion remain disabled while the job is owned or has an active workflow or attached chat run. The daemon rechecks these restrictions for user status changes and deletion.

## Persistence and focus

Menu status changes and drags share the existing manual-status endpoint, optimistic preview and rollback. Neither creates submission receipts. The new session-protected `DELETE /api/cards/:id` route calls the existing deletion transaction as the user and rejects active attached chat runs as well as workflow runs and ownership.

After a move, the destination page is revealed within the current view. If the card leaves that view or is deleted, focus moves to a neighboring visible card menu, falling back to the selected board view control or the empty board’s Add job action. The page owns mutation and deletion-dialog state so deleting the last card retains focus handling after the pipeline unmounts. Menu and dialog focus restoration yield to this board focus handling when an action removes or relocates its trigger.

## Verification

On Windows, the Context Menu key and Shift+F10 open actions for the focused job in both Open and Closed. A hidden Electron 44.11.1 check sent Chromium keydown and keyup events with 40 ms and 1,500 ms holds. A plain focused button received a browser-generated `contextmenu` after Context Menu keyup and before F10 keyup. On the board, all eight combinations kept one job menu open after release. Arrow Down selected **Open details** and Escape returned focus to the same card.

Headless browser regressions cover right-click opening and dismissal, context-menu copying, nested status moves and reopening, shared busy-run restrictions and deletion confirmations, shared hover movement, menu isolation from card opening and dragging, posting-link copying, withdrawal and reopening without switching views, keyboard access to individual grouped statuses, deletion confirmation and focus, failed status rollback, cancellation during attached chat work, whole-card mouse dragging, required brief review before crew execution, bounded phone-sized touch menus, and stationary reduced-motion hover. HTTP tests cover UI-session enforcement, deletion in every status, history replay, active-work rejection, and queued-work/routine cleanup. Existing board transaction tests cover approval invalidation and rollback.

## Contributor rules

Board job dragging uses `@dnd-kit/react` and `@dnd-kit/dom` with a floating preview, whole-card mouse dragging, per-status targets and screen-reader announcements. A shared shadcn/Base UI context menu opens on job-card right click or long press, alongside the three-dot card menu for touch and keyboard access to individual statuses through Move to…, contextual status and crew shortcuts, job details, posting-link copying and confirmed deletion. On the clay pipeline the menu button sits in the card's corner, appears on hover or focus (always on touch screens) and stays in place while the card lifts; Closed-view cards keep one Motion surface so the menu button follows their hover lift and tilt. The menu button never starts dragging. Status and deletion actions are disabled during owned workflow work or attached chat runs, with Cancel run available. Menu status changes keep the current Open or Closed view, while drags follow the destination; both reveal the destination (page) and restore focus to a visible menu button, the board view control or the empty board’s Add job action. Deletion uses the existing history-preserving transaction, invalidates approvals, cancels queued follow-ups and pauses attached routines, with no user-facing restore. See [docs/board-card-actions.md](board-card-actions.md). Users can drag an idle job from any status to any other status, including within a grouped column and reopening closed jobs. Drops record user-only status changes without launching agents, generating packets, exporting or submitting; the daemon rejects owned cards and active workflow or attached chat runs. Status changes atomically invalidate unused packet export approvals and update the user status timestamp. Crew workflow transitions and approval/export/browser submission gates remain enforced independently. Moves preview immediately and return on failure; the board follows successful drag moves between the Open and Closed views. Keep drag transforms separate from Motion's card tilt and layout animations.
