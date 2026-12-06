# AGENTS.md

Concise contributor instructions for Pitchcrew. Automated lints, typechecks, and tests enforce code style, workspace boundaries, component limits, CSS performance rules, lifecycle tables, and loopback binding (`bun run check`). This file keeps only what automated checks cannot catch.

## Branch and release workflow

- `dev` is the integration branch. Branch every feature/fix/maintenance PR from `dev` and target `dev`.
- `main` is the production release branch. Release only via a `dev` -> `main` PR labeled `release` (omitted from changelog), with a semver version bump prepared on `dev` first. Keep root and workspace `package.json` versions in sync. Merge `main` back into `dev` after release.

## Commands & local smoke discipline

- Use `bun run <script>` so Bun built-ins (`test`, `build`) do not shadow package scripts.
- Primary verification: `bun run check` (lint, format check, typecheck, Vitest, app build, landing build).
- Targeted test file: `bun x --no-install vitest run <path>` (add `--project unit-and-api` or `--project ui`).
- Real runtime integration: `bun run test:bun` (Bun daemon, MCP, bounded Node workers, board migration) and `bun run test:desktop` (E2E + hidden Electron smoke).
- Local desktop and packaged smoke checks must stay hidden and never take focus. Use `PITCHCREW_SMOKE_VISIBLE=1` only when the user explicitly requests a visible debugging run.
- Never silently remove `IsolatedWorker` V8 `resourceLimits` (Bun does not enforce `worker_threads.resourceLimits`, so extraction/verification helpers must run in genuine Node).

## Invariants

Breaking any invariant is a bug even if tests pass:

1. **No outward action without approval.** Any send, submit, post, email, or local export goes through a gated MCP tool checking an unused, exact-payload approval in MCP (never prompts or UI). Profile edits require `editProfile` plus either a direct user chat request or a single-use approval bound to exact edit & source. Every browser action gets a per-action exact approval record consumed before running; browser mode determines who authorizes it, except scheduled routines and external-MCP runs always stay Supervised and agents cannot change their browser mode.
2. **Provider code stays in `packages/adapters/`.** Orchestrator, board, and UI see only the runtime interface and normalized progress/results.
3. **Agents coordinate through the board only.** No adapter-to-adapter messaging and no shared runtime sessions across roles.
4. **Events are append-only and stay decodable.** Never delete or reinterpret stored events; schema additions bump `currentEventVersion` and retain decoders + replay fixtures for every prior version.
5. **Health checks have no side effects.** `detect()` never signs in, opens a session, or spends tokens.
6. **Runtime credentials stay private and user-controlled.** Secrets live only in the private credentials file or native CLI home; never put credentials in board events, snapshots, prompts, run folders, or agent tools.
7. **The daemon binds to `127.0.0.1` only.** Preserve Host/Origin, session-cookie, and per-run capability checks.
8. **User data never enters the repo.** Use temporary directories outside the repo and fictional fixtures in tests.
9. **Rules change only with user approval.** Agents propose instruction, role, or skill changes in chat and never apply them directly; packet rules change only through user Settings.

## Domain & policy references

- [CONTEXT.md](CONTEXT.md) — Canonical product language and `_Avoid_` term boundaries.
- [docs/design-language.md](docs/design-language.md) — Paper/clay material law, Bead Law, typography, and motion restraint.
- [docs/computer-use.md](docs/computer-use.md) — Browser permission-mode trust model and takeover/verification boundaries.
- [docs/analytics.md](docs/analytics.md) — Zero-PII telemetry ethics and interpretation boundaries.
- [docs/application-writing-quality.md](docs/application-writing-quality.md) — Editorial philosophy and advisory-only AI-detector rules.
- [docs/state-machines.md](docs/state-machines.md) — Generated lifecycle diagrams (`bun run docs:state-machines`; never edit by hand).
- `docs/adr/0001`–`0008` — Irreducible architectural decisions (drafting context isolation, per-job queues, native desktop browser, delegation rounds, skill delivery, Home as Needs-you desk, desktop/workspace dependency checks).
