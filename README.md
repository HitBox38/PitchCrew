# Pitchcrew

A local-first job-search workspace powered by a crew of role agents (Scout, Writer, Reviewer, Submitter, Tracker, Documenter, Career Coach, and Pipeline Coach) sharing an append-only SQLite board and scoped MCP tools.

## Quick start

Requires **Bun** (`.bun-version`) and **Node.js 22.18+ or 24.11+**.

```sh
bun install
bun run dev          # local daemon + Vite UI at http://127.0.0.1:4417
bun run desktop      # Electron desktop app
bun run check        # lint, format check, typecheck, tests, app & landing builds
```

Once the desktop workspace opens, closing its window asks whether to shut down Pitchcrew, keep it running, or cancel. Keeping it running hides the app on macOS and minimizes it on Windows and Linux. You can turn off **Ask before closing Pitchcrew** in **Settings → General**. The startup screen closes without asking.

## Architecture & privacy

- **Local-first:** Profile notes, exported packets, and the SQLite board live in `~/.pitchcrew` (or `PITCHCREW_HOME`), never in this repository. The daemon listens exclusively on `127.0.0.1`.
- **Approval-gated outward actions:** Packet exports, browser actions, profile edits, and crew rule changes pass through exact-payload MCP gates.
- **Bring your own CLI runtimes:** Pitchcrew launches installed provider CLIs (`packages/adapters/`) with scoped MCP access; it does not implement a provider agent loop.

See [AGENTS.md](AGENTS.md) for contributor invariants and [CONTEXT.md](CONTEXT.md) for canonical product terminology.

## License

MIT — see [LICENSE](LICENSE).
