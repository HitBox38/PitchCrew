# Event log

Rules for contributors and coding agents. If a change makes anything here false, update this file in the same change.

New events use the current version (`currentEventVersion` in `packages/core/src/events.ts`). Every earlier version stays decodable; never rewrite or delete stored events.

Opening a board stamps SQLite's `user_version` with `currentEventVersion` before anything else is written. A build refuses a board stamped with a higher number before writing anything, even its journal mode, closing it unchanged and naming the newer board format, because it could not decode that build's events. Only builds with this check refuse; releases before it cannot; the side-by-side updater never rolls back across that point (see [App updates](app-updates.md#side-by-side-updates-on-windows)). Boards from builds without the stamp read 0 and are stamped on their next open.

The crew's `pitchcrew_get_history` reads an 8 KiB page of event IDs, actors, timestamps, messages and card states, newest first. Pass `nextCursor` as `beforeEventId` for older events. Pass an `eventId` from that card to read a historical field such as `data.feedback` or the full `message`. Long values use the same field paging as `pitchcrew_get_card`. The board retains each complete snapshot.

- Version 42 adds the optional `personalApplicationAnswer` flag to user questions for missing personal facts in ordinary draft and review runs. Versions 1–41 remain decodable.
- Version 41 adds optional profile-edit confirmation data and its consumption record to user questions. Versions 1–40 remain decodable, and historical answers carry no profile-edit approval.
- Version 40 adds an optional tool kind (`tool`), one-line public target (`detail`) and failure reason (`error`) to run activity entries. Historical tool steps without them show the generic tool glyph and no target or reason.
- Version 39 adds the Accept edits (`edits`), Auto (`auto`) and Full access (`full`) browser modes to role, conversation override and run configuration records, an optional `mode` on automatic browser action approvals naming the mode that allowed them, and an optional `external` flag on chat requests sent by external MCP apps; versions 1–38 remain decodable.
- Version 38 adds optional bounded declared constraint, semantic group and choice-completeness evidence to inspected controls and confirmed form requirements; historical missing evidence stays unavailable and versions 1–37 remain decodable.
- Version 37 adds the optional `editProfile` role capability; absent historical grants remain disabled on replay and versions 1–36 remain decodable. Startup appends a new role event that turns the grant on for a seeded Documenter when saving was never on, including a stored false that was never preceded by true. A true followed by a later false stays false. A role whose first event is not from startup is left alone.
- Version 36 adds optional chat_request submission UUID/digest receipts; versions 1–35 remain decodable.
- Version 35 adds the optional user-owned skill includeInEveryRun delivery setting; absent historical settings mean full inclusion and versions 1–34 remain decodable.
- Version 34 adds `delegation_round` entities and optional `roundId`/`roundPart` fields on tasks; versions 1–33 remain decodable.
- Version 33 adds user-requested AI-text detector advisories on cards, each bound to the SHA-256 digest of the checked document.
- Version 32 adds Reviewer packet summaries and Writer revision notes, each bound to the exact packet digest.
- Version 31 binds browser action approvals to explicit session-owned tabs.
- Version 30 records separate user-approved task browsing grants.
- Version 29 adds exact browser hover, scroll and drag approvals; versions 1–28 remain decodable.
- Version 28 binds confirmed application form requirements and manual-inspection choices to packets.
- Version 27 adds advisory packet-to-job ratings and whole-packet reevaluation requests; versions 1–26 remain decodable.
- Version 25 adds writing guides, chat correction evidence and career plans; versions 1–24 remain decodable, including prerelease v24 quality records.
- Version 24 adds persistent job/standalone queue ordering, pause state and workspace capacity settings.
- Version 15 adds conversations, delivery requests, agent memory and native session checkpoints; versions 1–14 remain decodable without rewriting history.
- Version 14 adds optional user chat attachment metadata; attachment bytes remain in the data directory, outside events.
- Versions 1 through 13 remain decodable and replayable.
- Version 13 adds optional role default reasoning and effective chat overrides in run configuration snapshots; versions 1 through 12 remain decodable and replayable.
- Version 12 adds optional user-reviewed role `defaultInstructionBase` revision and exact source text; versions 1 through 11 remain decodable and replayable.
- Version 11 adds optional user-only card `weight` and `lessons` fields; absent fields mean weight 0 and no lessons.
- Comeet and Workable widen the card `discovery.provider` values without a new version; older events keep their values.
- Tag merges and stale-submission marks use ordinary card events.
- Version 10 adds card job-discovery provenance and the optional `discoverJobs` capability.
- Versions 1 through 10 remain decodable and replayable, including prerelease version 10 learning snapshots, without rewriting history.
- Version 9 adds configurable role identities, explicit workflow seats, retirement, profile-maintenance proposals, tracking signals/checkpoints, form assessments, submission attempts, frozen artifact manifests, pipeline reviews, run configuration snapshots and opt-in profile/application/submission/review capabilities.
- Versions 1 through 8 remain decodable and replayable.
- Version 8 adds routine events, scheduled-run metadata and the optional routine-management capability; versions 1–7 remain decodable and replayable.
- Version 7 adds optional message notification priority; versions 1–6 remain decodable and replayable.
- Version 6 adds computer-use capability and browser action approvals; versions 1–5 remain decodable and replayable.
- Version 5 added skill provenance and skill proposals.
- Version 4 added managed skills and version 3 added optional connector capabilities.

Every card, role, skill, skill proposal, run, approval, computer approval, message, role proposal, task and routine update appends a versioned event and changes its projection atomically. Rebuild replays events in order.

Version 43 adds optional `runtimeLimit` metadata to runs and the `limit` queue pause kind with `limitRoleId` and `limitThreadId`. Versions 1-42 remain decodable; stored events are never rewritten.

Version 44 records the job status when a Writer workflow follow-up is queued. Versions 1–43 remain decodable. Follow-ups without this status can still wait for review.
