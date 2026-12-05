# Event log

Rules for contributors and coding agents. If a change makes anything here false, update this file in the same change.

New events use the current version (`currentEventVersion` in `packages/core/src/events.ts`) on a blob-format board, and version 44 on an inline board (below). Every earlier version stays decodable. Never delete stored events or change their meaning; stored events change only through the versioned board migration below, which preserves meaning and keeps the previous file.

SQLite's `user_version` is the board's open-compatibility stamp: the newest event version that opened it. `classifyBoard` (`packages/board/src/board/format.ts`) reads it and the schema before anything is written, for both `prepareBoard` and `createBoardContext`. A build refuses a board stamped with a higher number before writing anything, even its journal mode, closing it unchanged and naming the newer board format, because it could not decode that build's events. Only builds with this check refuse; releases before it cannot; the side-by-side updater never rolls back across that point (see [App updates](app-updates.md#side-by-side-updates-on-windows)). Boards from builds without the stamp read 0. An open raises the stamp within the board's format (to 44 for an inline board, to `currentEventVersion` for a blob board) and never lowers it.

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

Version 45 stores run `configuration.role` and `configuration.skills` and card `packet` and `formAssessments` once by content: the event holds `{"blob":"<sha256 of the JSON>"}` and the JSON lives in the `blobs` table (`digest`, `json`). Empty values stay inline. Run projections keep the skills marker; card projections and every other projection stay inline, so approval digests and SQL over projections are unchanged. Readers resolve markers before decoding (`decodeStoredEvent`, `resolveBlobs`, `runSkills`); a missing blob raises `BoardStorageError` naming the event and path. Versions 1–44 remain decodable.

## Board formats

| Format    | Stamp | Events written        | Sub-documents                                          |
| --------- | ----- | --------------------- | ------------------------------------------------------ |
| 0, inline | ≤ 44  | version 44            | inline in every event                                  |
| 1, blobs  | ≥ 45  | `currentEventVersion` | run role/skills and card packet/assessments in `blobs` |

A format-0 board stays fully usable: if its migration is skipped, the build writes inline version 44 events and older builds can still open it. Older builds cannot read a format-1 board, and no downgrade path exists.

## Storage migration

`prepareBoard` (`packages/board/src/board/migration.ts`) runs at daemon startup under the board lease (see [Background service](background-service.md#board-lease)), before the crew opens the board. It returns `fresh` only for an absent board with no candidate or backup. In every other case the crew opens the board with `existing: true`, so a board that goes missing or empty after preparation raises `BoardRecoveryError` and is never replaced with a new one. It migrates a format-0 board to format 1 once:

1. **Recovery** (writes nothing it cannot undo):

   | Files found                                                                                      | Result                                                                                                                  |
   | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
   | no `pitchcrew.db`, no migration files                                                            | nothing here; the crew's first open creates a format-1 board, after onboarding has seen a new install                   |
   | an empty `pitchcrew.db`, no migration files                                                      | create the format-1 tables in it                                                                                        |
   | no `pitchcrew.db` or an empty one, with `pitchcrew.db.migrating` or `pitchcrew.pre-migration.db` | `BoardRecoveryError` naming the files; nothing is created                                                               |
   | a format-1 board                                                                                 | open it, first syncing the folder if it was never adopted; a leftover candidate is logged, a stale attempt file removed |
   | a format-0 board                                                                                 | remove a leftover candidate and its journal, and a backup that is a hard link to the board itself, then migrate         |
   | a newer stamp                                                                                    | refused unchanged                                                                                                       |

2. **Decide.** Skip when this build recorded a failure (`migration-failure.json`), when two earlier attempts on this build stopped without finishing (`migration-attempt.json`; a handled failure, a lock included, removes it and never counts; the failure is recorded before that file is removed), when free space is below the board plus its WAL, or when the schema holds an object the migration does not know.
3. **Prepare.** Checkpoint the WAL (TRUNCATE) and switch the board to `journal_mode=DELETE`, so it has no sidecars. Record the source identity (bytes, mtime, last event id, event and entity counts).
4. **Back up.** Move an older `pitchcrew.pre-migration.db` aside to `pitchcrew.pre-migration.<UTC stamp>[-n].db`, then hard-link the board to `pitchcrew.pre-migration.db`. A file system without hard links records a failure for this build.
5. **Build** `pitchcrew.db.migrating`: events, entities, other tables and `sqlite_sequence` copied in keyset batches (250 rows or about 50 ms, yielding and collecting garbage between batches; the first page has no lower bound, so the smallest rowid is included), the `board_migration` record, indexes and triggers. A legacy value at a marker path that already has the marker shape is a deterministic failure, because format 0 never holds markers.
6. **Verify** before adoption: every run and card event decodes to identical JSON (markers resolved) and every other event is byte-identical, and every run record resolves to its source while other records are byte-identical, in lockstep; events, entities, other tables and `sqlite_sequence` match by count, and the last two also by `EXCEPT` both ways; `quick_check` is ok.
7. **Seal**: `journal_mode=DELETE`, `synchronous=FULL`, stamp 45, fsync.
8. **Switch.** Before every attempt, re-check cancellation, that the board is still the backup's linked file with the recorded size and mtime, and that it has no sidecars, then one replacing `rename` of the candidate over `pitchcrew.db` (retried for 5 s while Windows holds the file). The board path holds either the original or the verified candidate at every moment; the original is also at the backup link from step 4 on. On POSIX the folder is then synced; a failed sync raises `BoardRecoveryError`, keeps the backup, and is retried before the next start opens the unadopted board.

Any failure before the switch removes the candidate and the backup link and leaves the original in place, but only while `classifyBoard` still finds an inline board there whose tables answer the board's latest-event, record and projection-write queries; a board that is missing, empty, missing those columns or otherwise unusable raises `BoardRecoveryError` naming the board, candidate and backup, and keeps both files. Deterministic failures (a decode or verification mismatch, an unknown schema object, no hard links, two unfinished attempts) are recorded against the build in `migration-failure.json` and retried only by another build. Transient ones (disk space, I/O, locks, a stop) retry at the next launch. Startup then continues on the inline board and reports `Storage update skipped: <reason>. Pitchcrew will retry at the next launch` (or `after the next update`).

An inline board read after a skipped migration keeps values shaped like markers as the legacy data they are: event, single-value and workspace readers resolve markers only on format 1. The first open of the migrated board sets the record's `adoptedAt`. The `board_migration` row holds `migrationId`, the source identity, `targetBytes`, `verifiedAt`, `adoptedAt`, `noticeShownAt` and `backupDeletedAt`.

### Backup retention

After startup is ready, `retainMigrationBackup` deletes `pitchcrew.pre-migration.db` only when all of these hold:

- The board is format 1.
- The record was verified and adopted, `adoptedAt` parses to a time at least 14 days ago, and there is no `backupDeletedAt`.
- The backup's bytes, mtime, last event id and event count equal the record's source identity (opened read-only).
- The open board is still the file at `pitchcrew.db`, with the same device and inode.
- The primary passes `quick_check`.
- The primary's migrated events (ids up to the backup's last) match the backup's by step 6's lockstep check, smallest rowid included, and by count.
- Every stored value parses and hashes (SHA-256) to its digest.
- A scan of the events with a 64-bit cursor finds stored data for every marker.
- The checks yield between batches, so just before the unlink both paths must still name the files seen at the start, the backup with the same size and mtime.

It unlinks the backup first, then sets `backupDeletedAt`. On any failure it keeps the backup and logs once. Files moved aside in step 4 are never deleted automatically.

### Restoring the backup

1. Quit the app and stop the background service (`bun run service stop`, or Settings).
2. Move `pitchcrew.db`, `pitchcrew.db-wal`, `pitchcrew.db-shm` and `pitchcrew.db-journal` aside together, so the backup never pairs with another board's journal.
3. Copy `pitchcrew.pre-migration.db` to `pitchcrew.db`, then start.

Everything recorded since the migration is lost, including submission outcomes and approval decisions, so check recent applications before letting agents retry anything. The restored board is format 0 and migrates again at the next start. Only a build that reads format 1 can open a migrated board; restoring the backup is the only way back for an older build.
