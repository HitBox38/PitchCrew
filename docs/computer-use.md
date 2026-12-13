# Browser computer-use trust policy

Irreducible safety boundaries for agent browser sessions (implementation details live in `packages/core/src/browser-modes.ts`, `packages/mcp/`, and `packages/desktop/`).

- **Per-action approval records are mandatory in every mode:** Browser permission modes decide _who_ authorizes each record (the user vs the server), never whether an approval record exists. Every action binds run, role, card, page fingerprint, and upload contents and is consumed before execution.
- **Supervised browsing** applies to scheduled routines, external MCP messages, agent-authored next steps and every follow-up that originates from them. A new message the user writes in a handoff thread uses the configured browser mode. Clicking Run on a saved routine uses the agent’s browser permissions for that conversation. Agents can never change their own browser mode.
- **Full access is not outcome verification:** Even when `Full access` automatically approves marked final submissions and bound dialog continuations, an agent's success report never establishes a submitted application. Submission verification remains a separate user confirmation.
- **Uncertain submissions allow no blind retries:** An uncertain submission may continue only via a separately approved browser dialog bound by `submissionAttemptId` to the same run, card, current exported packet, and observed dialog. Never retry clicks, keypresses, or navigations automatically.
- **Manual takeover never auto-returns:** When the user takes manual control, agent inspection and actions pause until the user explicitly returns control. Session expiry, disconnect, or errors never silently hand control back to the agent.
- **Website scripts are untrusted:** Third-party page scripts remain outside payload verification. Never fall back from isolated application briefs to raw untrusted job-posting text (see `docs/adr/0001-separate-job-sources-from-drafting-context.md`).
