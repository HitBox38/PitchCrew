# Runtime setup

Pitchcrew starts an installed agent CLI for each chat or workflow run. **Settings > Runtimes** guides installation, native account sign-in and model choices, with compatibility, authentication and update status reported separately. Open **Set up** or **Manage** for a runtime, then select its default model and reasoning in Crew settings. See [runtime setup and model choices](runtime-setup.md) for the complete flow and its limits.

After installing a runtime while Pitchcrew is open, select **Recheck installation** in its setup dialog. Automatic detection searches `~/.local/bin`, `~/.grok/bin` and `~/.opencode/bin` after the inherited `PATH`, so native installations in those folders work without restarting the app. For another location, save an absolute executable path under **Executable location**; the same workspace selection applies to checks, model discovery, native sign-in, maintenance and future agent runs. Otherwise installations in newly added `PATH` folders require restarting the daemon or background service with the updated environment.

For missing runtimes, Pitchcrew can install the official npm distribution of Claude Code, Codex, Gemini CLI, OpenCode, GitHub Copilot CLI, Grok Build, Pi and oh-my-pi into a dedicated workspace data prefix. Cursor Agent, Goose, Kiro CLI and Hermes Agent retain manual first-install guidance. Installation is explicit, cancellable and verified before adoption; it does not replace an existing global installation or change system `PATH`. Executable changes invalidate saved native conversation sessions and cached readiness before committing the new selection, and are blocked while the runtime is in use.

Pitchcrew can save allowlisted per-runtime authentication variables in a private workspace credentials file, with secret values write-only to the UI. Other native credentials remain with their CLI; Grok additionally has a workspace-managed native auth home and bounded private credential transport. Saved overrides and daemon inheritance apply consistently to sign-in, checks, discovery and agent work. Isolated configuration can exclude ambient login files, so an external interactive login is not always sufficient. See [runtime authentication](runtime-authentication.md) for the exact support matrix, storage and recovery boundaries.

These integrations have subprocess contract coverage. Live provider executions are not part of automated verification.

The 30-minute runtime limit measures wall time and includes inference, tool waits and activity between steps. Progress does not reset the timer. A timeout by itself does not identify which step used the budget. Once a CLI or ACP runtime exits or is asked to terminate, Pitchcrew allows up to two seconds for its streams to close. It then releases any remaining streams and settles the turn even if a descendant inherited a pipe. A timeout still follows the queue's explicit failure recovery.

Before launch, independent assigned-skill and instruction-file writes run concurrently and all settle before setup finishes, including on failure. Queue dispatch checks lane and workspace capacity before reading Profile prerequisites, then rechecks admission after asynchronous validation. Authentication and final state/permission checks still gate every launch.

Assigned skills use one shared delivery plan in runtime prompts and generated instruction files. Skills marked **Include in every run** and explicit selections include full instructions immediately; other assigned skills expose only catalog metadata and load through the scoped `pitchcrew_read_skill` MCP tool. Reads return the active run's frozen version, never the latest board or upstream text. Source extraction, review-deadline decisions, summary-only turns and waiting-question states receive no reader. Native discovery remains disabled where adapters disable it; oh-my-pi explicitly permits the reader in ordinary chat. A delivery-format revision resets existing native sessions on rollout. See [skill delivery](skills.md).

## Executables and models

| Runtime            | Executable     | Model setting                                    |
| ------------------ | -------------- | ------------------------------------------------ |
| Claude Code        | `claude`       | CLI model name, or empty for its default         |
| Codex              | `codex`        | CLI model name, or empty for its default         |
| Gemini CLI         | `gemini`       | CLI model name, or empty for its default         |
| OpenCode           | `opencode`     | `provider/model`, or empty for its default       |
| GitHub Copilot CLI | `copilot`      | CLI model name, or empty for its default         |
| Cursor Agent       | `cursor-agent` | CLI model name, or empty for its default         |
| Goose              | `goose`        | `provider/model`, or native environment defaults |
| Kiro CLI           | `kiro-cli`     | CLI model name, or empty for its default         |
| Grok Build         | `grok`         | CLI model name, or empty for its default         |
| Pi                 | `pi`           | `provider/model`, or empty for its default       |
| oh-my-pi           | `omp`          | `provider/model`, or empty for its default       |
| Hermes Agent       | `hermes`       | `provider:model`, or native environment defaults |

Crew settings provide a searchable model picker. Native catalogs are loaded where supported and cached for five minutes; **Refresh models** forces a new check. Curated suggestions are labeled separately. The setup dialog's **Models** step manages workspace favorites, picker visibility, order and explicit unverified custom definitions, including supported reasoning metadata. These preferences do not rewrite saved agent or conversation selections; a selected hidden or unlisted model remains visible to its editor. Changing runtimes resets the model to the CLI default. See [model discovery](model-discovery.md#workspace-model-choices).

If the preferences file cannot be read, native discovery and native reasoning remain available with a visible recovery warning. Preference editing is disabled until explicit recovery, which keeps the damaged file as a backup and resets choices for all runtimes. Saved custom selectors remain visible, but unavailable custom metadata does not grant reasoning support.

Installation checks read the CLI version. Authentication probes use native status/account metadata where available, without a model request. A reliably missing sign-in or required environment variable holds new work; an inconclusive check is labelled unverified and permits an attempt. Checks use Pitchcrew’s actual isolated authentication settings. A present API key is configured, not verified account access. Model discovery does not start an inference turn, and a listed model does not guarantee that your account can use it. See [model discovery](model-discovery.md) for commands, fallbacks and limits.

## Authentication checks and runtime updates

Authentication results are shared by runtime/model and effective authentication configuration for five minutes. Startup, **Recheck sign-in**, post-update verification and stale preflight checks refresh them. Retrying after fixing sign-in forces a fresh check. Codex, Claude Code and Cursor support native browser sign-in; Claude accepts a code only when requested. OpenCode and Copilot use dedicated auth-only PTYs. Grok offers device-login PTY and ACP browser methods advertised by its installed CLI, using workspace-managed native credentials. The remaining runtimes retain credential settings and external native guidance, without claiming universal in-app OAuth. Native readiness checks do not create an inference turn. Provider credential files and secret values never enter maintenance state.

**Credentials and provider settings** is available for all twelve production runtimes. Its allowlist excludes shell, tool and startup overrides. Secret fields report saved, inherited, disabled or unset without returning saved or inherited secret values. Saved settings use an opaque optimistic revision, live outside board events and run folders, and can be recovered only through a confirmed private-backup reset affecting all runtime overrides. The same asynchronous runtime scope applies them to metadata and work; installers remain separate.

Codex exec uses `CODEX_API_KEY`. A configured or inherited key remains **Unverified** without a model request; native ChatGPT account metadata is not proof that the key works. Kiro requires its supported key. Grok accepts an xAI key or workspace native OAuth, with native OAuth taking precedence. Pi, OMP and Hermes check missing keys for explicitly selected supported providers. Unsupported or inconclusive probes report unknown rather than claiming success.

Native sign-in, optional confirmed sign-out and credential edits reserve an idle runtime and invalidate existing native conversation sessions before credentials can change. The native child has a five-minute attempt limit; the countdown does not claim the provider's authorization URL expires at that time. Cancel stops the owned flow and clears cached readiness, but cannot roll back an account change that raced with a browser callback. Temporary interactions remain private, memory-only setup state and never enter board events, snapshots or agent tools. Authentication state polling does not launch native probes; method discovery is separate, exclusive and cancellable. Setup and model-choice mutations require the local user session. See [authentication interactions and isolation](runtime-authentication.md#shared-interaction-contract).

Installed runtimes check stable-release availability when the app opens and daily while open. **Check runtime updates automatically** is a separate default-on workspace preference; **Check for updates** refreshes immediately. When release checks are disabled, **Recheck installations** checks local runtimes instead. **Update** is always a user action. The daemon shares checks and update progress across browser tabs and Electron. Notifications quietly link to the exact runtime, including while an update runs and after its outcome.

Updates preserve the installation method and use the latest stable version from that distribution. Verified npm installations use their original prefix; verified Homebrew formulae/casks use Homebrew and its own stable release metadata. Deliberate pins and ambiguous installations stay manual. Known native Claude, Codex, OpenCode, Grok and Cursor layouts can use their native updaters. Other installer layouts show manual instructions. No elevation or interactive password collection is offered. A failed or unsupported check never claims a runtime is current.

The current release-source/installer coverage is:

- Claude, Codex, Gemini, OpenCode, Copilot, Grok, Pi and OMP: their exact official npm package, or the verified owning Homebrew distribution where configured. Proven native layouts use the same version train.
- Cursor Agent: its official installer’s published CLI version, with a native updater only for its recognized per-user layout. The installer script is read as bounded metadata and never executed by Pitchcrew.
- Goose and Hermes: their public stable GitHub release; Goose can update through a verified Homebrew install. Hermes source/native installs remain manual because its native updater follows a branch and can prompt for configuration.
- Kiro: verified Homebrew metadata/installations; other layouts retain setup/manual guidance when a stable update source cannot be verified.

Update is disabled while a runtime is in use. A request made while sign-in, installation, an executable change or a credential change holds the runtime is refused with a reason rather than ignored; repeating Update while that runtime's own update runs returns its progress. Active deep reviews reserve Writer, Reviewer and alternative runtimes between stages; waiting for user input releases them after all CLI work stops. Queued work alone is idle. New work waits while updating/verifying; other runtimes continue. Progress shows preparing, updating and verifying, with expandable bounded, redacted installer output. Navigate away and return through the notification without cancelling the operation.

An installer finishing successfully is insufficient: Pitchcrew verifies the active CLI’s compatible installed version reached the advertised target. Authentication remains a separate result. Failures recheck the installed runtime and resume eligible work if the old version remains usable. Otherwise work waits with repair instructions. There is no automatic downgrade, reinstall or replay of an interrupted updater. An installer worker holds a shared per-user SQLite OS lock until its subprocess stops; daemon disconnect cancels that owned subprocess. Restart recovery waits for a surviving worker and rechecks the installation before releasing work.

Quitting a desktop that owns its daemon waits for an in-progress update and offers **Cancel quitting**. Service-owned daemons continue after the desktop closes. Pitchcrew’s own install-and-restart also waits before stopping its daemon/service. Forced shutdowns are recovered as interrupted maintenance. Source and packaged launchers retain their existing ownership rules.

`runtime-maintenance.json` stores preferences, release/check metadata and bounded operation outcomes outside board events. Account tokens and credential files are excluded. Local authentication probes have a 15-second deadline, public metadata reads have a 10-second deadline and 256 KB bound, and installers have a ten-minute deadline. Daily release failures retain known notices and successful-check times. `PITCHCREW_RUNTIME_UPDATE_CHECKS=0` disables public runtime release checks and in-app updates; the general `PITCHCREW_UPDATE_CHECKS=0` switch also disables them. Direct `createDaemon()` construction keeps account/release probes off unless explicitly enabled, so fixtures stay isolated.

## Runtime-specific notes

### Claude Code and Codex

Connect the CLI's native account in **Settings > Runtimes > Sign-in**, or save supported API-key/provider variables under **Credentials and provider settings** and recheck before launching runs. Codex uses `CODEX_API_KEY` for exec; Claude exposes its supported key, token, endpoint and cloud-provider switches. Arbitrary native provider configuration is not edited by Pitchcrew. Select a model or leave the setting empty for its default. Provider-specific launch configuration lives in [the adapters package](../packages/adapters/src).

The per-run stdio server validates its scoped capability and discovers optional tools in one local daemon request before it answers the MCP handshake. The daemon checks current permissions on every tool call.

Codex turns, including resumed conversations, require the scoped Pitchcrew MCP server to initialize before execution. If Codex reports a fatal Pitchcrew handshake timeout before emitting any session or turn events, the adapter retries once within the same run and deadline. A repeated timeout or any other startup failure fails the run. The adapter approves native calls for that server (`mcp_servers.pitchcrew.default_tools_approval_mode="approve"`), so local job deletion can proceed through Pitchcrew's own gates. Packet export, browser interaction and settings proposal approvals, the read-only sandbox and disabled native shell tools still apply.

The scoped run token never appears on a runtime's command line, where other local users could read it from the process list. Codex receives only the environment variable names (`mcp_servers.pitchcrew.env_vars`) with values in the child environment. Claude Code receives `--mcp-config <path>` pointing to a per-launch, owner-only (0600) file in the run's isolated folder; the file has a unique name, so concurrent launches sharing a folder never collide, and it is removed when the CLI exits. Resumed conversations get a fresh file and token each turn.

Source extraction exposes no callable MCP tools. Its scoped server answers `tools/list` with an empty list so required-server discovery succeeds without granting access to profile, crew, browser or workflow actions.

### Gemini CLI and OpenCode

The adapters target Gemini CLI 0.62 and OpenCode 1.18 or 2.x; older versions may need an upgrade.

Gemini CLI receives per-run system settings that disable built-in tools, extensions, skills and hooks, allowing only Pitchcrew MCP.

OpenCode receives an isolated configuration directory and a fresh session. OpenCode 1.x also gets `--pure` to disable external plugins; OpenCode 2.x, which removed `--pure`, `--verbose` and `--variant`, runs with `--standalone` so a private server applies the isolated configuration instead of the shared background service, and takes reasoning as `provider/model#variant`. Only a readable 0.x or 1.x version keeps the `--pure` flags: a CLI whose version can't be read (a failed or slow `--version`) is treated as 2.x, so the choice fails closed. Before each 2.x run, Pitchcrew reads that private server's effective agents (`debug agents`) with the run's own environment and refuses to start unless the scoped `pitchcrew` agent exists and its last wildcard rule denies everything but Pitchcrew tools; a CLI that can't answer the check is refused the same way. Permissions deny tools except `pitchcrew_*`, and automatic session sharing is disabled. User configuration, including custom provider definitions, is not loaded. Built-in providers use the CLI's existing sign-in or environment configuration.

### GitHub Copilot CLI

The adapter targets Copilot CLI 1.0.91. It uses an isolated `COPILOT_HOME`, exposes only `pitchcrew/*` tools, and disables built-in MCP, hooks and session export. Its MCP server configuration is passed as `--additional-mcp-config @<path>`, a per-launch owner-only (0600) file in the run folder that is removed when the CLI exits, so the scoped run token never appears on the command line.

Use the setup dialog's dedicated native sign-in terminal, native keychain authentication or supported token settings. Fallback tokens stored in the user's Copilot configuration file are not imported into isolated agent runs.

### Cursor Agent

Cursor Agent **2026.09.26 or newer** is required. Older builds appear unavailable because they cannot isolate global MCP discovery.

The adapter uses isolated CLI settings and project MCP configuration, allows `Mcp(pitchcrew:*)`, and denies shell, file reads/writes and web fetching. It runs without `--force` or automatic tool review. Native credential and data locations remain unchanged. Runtime-managed enterprise policies and account extensions remain subject to the runtime's behavior.

### Goose

The adapter targets Goose 1.44.0. Choose `provider/model` with `openai`, `anthropic`, `google`, `ollama` or `openrouter`, or set `GOOSE_PROVIDER` and `GOOSE_MODEL` before starting the daemon. Providers that launch another agent CLI are excluded.

Goose receives an isolated `GOOSE_PATH_ROOT` and a recipe containing only Pitchcrew MCP, with no saved session. User configuration, plugins and hooks are not imported. Use native keyring or environment authentication; file-based credentials in user configuration are not imported.

### Kiro CLI

The adapter targets Kiro CLI 2.26.1. Save `KIRO_API_KEY` in this runtime's credential settings or inherit it from the daemon environment for native headless authentication; existing login files are not imported.

Kiro runs a fresh ACP session with the V2 engine and isolated `KIRO_HOME`. The generated agent exposes only `@pitchcrew/*`, with external MCP discovery, powers, resources and hooks disabled. Pitchcrew declines ACP permission requests and provides no filesystem or terminal client capabilities.

### Grok Build

The official xAI Grok Build CLI **1.0.45 or newer** is required. Use workspace native device/ACP sign-in or save/inherit `XAI_API_KEY`. Ambient user login files are not imported. The workspace native OAuth account takes precedence over the key; use confirmed Sign out to switch to API-key authentication.

Grok receives an isolated `GROK_HOME` and a fresh headless session. OAuth-backed work copies only managed workspace credentials into private temporary homes outside job run folders, serializes refresh-token use and conditionally writes refreshes back before cleanup. API-key work retains independent homes and can run in parallel. Only Pitchcrew MCP and its native MCP search/call helpers are available. Native file reads, shell, editing, web and subagent tools are excluded; memory, compatibility discovery and automatic updates are disabled. The authentication-only ACP client grants none of those host/tool capabilities and sends no user prompt. See [Grok workspace OAuth](runtime-authentication.md#grok-workspace-oauth).

### Pi and oh-my-pi

Pi requires **1.0.0 or newer** from the current `earendil-works/pi` project, which includes native MCP support. Older packages without that support appear unavailable. The adapter uses an isolated `PI_CODING_AGENT_DIR`, loads only the built-in MCP extension, and disables built-in tools, ambient extensions, skills, prompt templates, context files and session persistence.

oh-my-pi requires **18.4.9 or newer**. It receives isolated configuration and data paths and exposes Pitchcrew MCP tools. Ambient plugins, foreign configuration discovery, native tools, rules, skills, memory and auto-learning are disabled. On Windows, the Pitchcrew data folder must be on the same drive as the user home so OMP can isolate its configuration root.

Ordinary oh-my-pi chat exposes the scoped LinkedIn draft checker and conversation,
memory, crew-message, user-question and progress tools needed by the bundled
career skills. These are Pitchcrew MCP tools, not native memory or shell tools;
the daemon rechecks run access and role permissions on every call.

Both use allowlisted provider variables saved for this runtime or inherited from the daemon, such as `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`. User auth files, OAuth login files and custom provider configuration are not imported. No auth-only native mode is integrated, so Pitchcrew does not start an interactive chat to sign in. Leave the model empty for the runtime default or use `provider/model`.

### Hermes Agent

[Hermes Agent](https://hermes-agent.nousresearch.com/docs/reference/cli-commands/) **0.21.5 or newer** is required for structured one-shot output. The adapter runs `hermes chat --query-file - --oneshot --format stream-json` in an isolated `HERMES_HOME`, exposing only the `pitchcrew` toolset. User configuration, login files, plugins, ambient rules, memory and background self-improvement are not imported or enabled. Pitchcrew's role instructions and assigned skills arrive in the prompt.

Save supported provider variables in this runtime's credential settings or inherit them from the daemon, such as `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`. Credentials saved by `hermes model` in the user's `.env` or auth files are not imported. Dedicated native OAuth is not wired; a saved credential remains configured, not verified provider access. Use `provider:model` with `openrouter`, `anthropic`, `openai-api`, `gemini`, `nous`, `xai` or `lmstudio`. For example, `openrouter:anthropic/claude-sonnet-5-5` retains OpenRouter's full model selector. Bare model names and an empty model use `HERMES_INFERENCE_PROVIDER`, defaulting to `openrouter`; empty models use that provider's Hermes default. Agent CLI/ACP providers and MoA presets are excluded. Native model discovery is not supported; the picker shows curated OpenRouter suggestions and accepts custom selectors.

### Native tool activity

In chat turns (source extraction included) and deep-review stages, each runtime's `tools.ts` parser, registered in `packages/adapters/src/activity/parsers.ts` (Kiro uses the shared ACP parser in `packages/adapters/src/activity/acp-tools.ts`), turns the runtime's own tool calls into activity steps with a kind, a one-line target and, on failure, a reason; ordinary workflow runs show none, and Demo reports its fixed steps directly. Workflow and document-correction runs set `RunContext.onToolFailure`, so their parser still reads the stream and passes on only each failed call's closed failure (its reason, kind and any reviewed tool name) for diagnostics. Calls to Pitchcrew's MCP server are matched by server name, carry only the tool name and are left to the daemon gateway, except a call that failed before the daemon received it, which becomes one failed crew step. Launches disable most built-in tools, so most steps come from the gateway. A runtime's own timeout on a Pitchcrew call that the daemon still finishes shows both steps. Parsers skip events a stream marks as a sub-agent's, bound their per-run call maps to 256 entries, ignore malformed events, see each event exactly once (after any thinking marker the same event carries) and run inside their own error guard, so they never change a reply or result. See [chat turn activity](chat-turn-activity.md) for targets, reasons and redaction.

- **Claude Code:** calls start from complete assistant messages; permission denials in the result event fail the open call as not allowed; `Exit code N` results show the code and last output line; input Claude Code could not parse as JSON fails as invalid input showing only Claude's first sentence, and its quote of the raw input is dropped.
- **Codex:** `item.started` and `item.completed`; an item still in progress when the turn ends is interrupted, a declined item fails as not allowed, and plan updates re-send one completed step with `N/M done`; a subagent (`collab_tool_call`) step names only its collab tool, never its prompt. Any MCP-level error on a Pitchcrew call counts as before the gateway.
- **OpenCode:** only finished calls are reported; a non-zero `bash` exit fails the call; calls rerouted to its `invalid` tool keep only the failure type, since that text quotes the arguments.
- **Gemini CLI:** a command's non-zero exit arrives as success and stays completed; Gemini's own refusals (policy violation, unregistered tool, invalid parameters) count as before the gateway; `mcp_tool_error` text embeds arguments and results, so it is never shown, and only a client or SDK error in its embedded response counts as before the gateway.
- **GitHub Copilot CLI:** sub-agent events (envelope `agentId` or `parentToolCallId`) are skipped, for commentary too; a call refused before `tool.execution_start` is described from the assistant's tool request; a non-zero shell exit fails the call even when Copilot reports success.
- **Cursor Agent:** refusals (`rejected`, `permissionDenied`) count as before the gateway; a call whose completion never arrives stays running until the turn settles and is then interrupted; an unrecognized result is an `unclassified` failure.
- **Goose:** errors are rmcp `<code>: <message>` text (`-32002` not found, `-32602` invalid input); a response with an error status means Goose could not run the call, so it counts as before the gateway; a request whose arguments Goose could not parse (not a JSON object, malformed or cut off) fails at once as invalid input and shows only the fixed sentence, because Goose's text quotes the raw arguments, and Goose's later answer for that call is dropped.
- **Kiro CLI:** only standard ACP session-update tool calls (`tool_call`, `tool_call_update`) are read; Pitchcrew calls are recognized by Kiro's identity metadata (CLI v3's `_meta.kiro.mcpTool.identity`, or the V2 engine's `_meta.kiro.mcpServerName` and `toolName`), else by an `@pitchcrew/<tool>` title (`Running: @pitchcrew/<tool>` on the V2 engine) or a bare Pitchcrew tool name; a call starts once it is named and its latest status, kept across updates that omit it, is in progress, or when it arrives settled; `think` calls never show, and a denied call fails as not allowed before the gateway.
- **Grok Build:** its streamed ACP-style updates use the same parser; tool discovery (`search_tool`) shows only when it fails.
- **Pi and oh-my-pi:** validation errors drop the echoed `Received arguments:`; the agent loop's own refusals and oh-my-pi's `MCP failure` blocks (timeout or unavailable) count as before the gateway.
- **Hermes Agent:** its executor sends no call IDs, so results match calls first in, first out by tool name; its own MCP client errors (server not connected, `MCP call failed:`, `Unknown tool:`, `timed out after`) count as before the gateway; `delegate_task` shows no target, since its goal is the whole instruction the model wrote.

## Demo

Demo is a deterministic fixture runtime with no model, authentication or AI calls. It is available only when the daemon starts with `--dev`. Existing Demo roles retain their history in production but cannot run until you select a real runtime.

Return to the [README](../README.md) for workspace setup and the application workflow.

## Managed deep-review child runs

Codex, Claude Code and OpenCode advertise audited deep-review child support. Development Demo provides deterministic provider-free coverage. Pitchcrew starts each child as a fresh isolated CLI run with its own scoped MCP capability, run directory, cancellation signal and saved result; it does not enable native subagent, shell or filesystem tools or implement a provider agent loop. The capability describes launch isolation and a conservative four-child concurrent capacity per runtime per review, not provider quota or account entitlement. Other runtimes cannot silently substitute for an unsupported selection.

Children normally inherit the effective saved Reviewer runtime/model. User-configured per-review alternatives are explicit and do not rewrite Crew settings. Invocation permissions are rechecked on every child request. Unavailable/failed children are reported, while the parent can finish using available findings. Children see the candidate resume, confirmed job data and verified evidence without other readers’ notes; only the parent consolidates conclusions.

Deep-review phases and children share an initial 30-minute wall-clock budget. The parent can extend it by 1–30 minutes per scoped call with a concrete explanation, including considering a Writer time request in a separate parent decision turn. Existing CLI processes observe approved extensions. Children request time through the parent; they cannot extend deadlines or recursively delegate. Questions end execution and preserve remaining time for a fresh continuation. Stop always cancels the full workflow and child processes. Ordinary CLI/ACP turns retain the fixed 30-minute limit.

## Contributor rules

Codex launches, including resumed chats, require the scoped Pitchcrew MCP server at startup and approve its native tool calls through server-specific configuration. Pitchcrew's gateway retains capability and exact-action approval enforcement; read-only sandboxing and disabled native shell tools remain. See [docs/runtimes.md](runtimes.md).

Runtime installation/compatibility, configuration-specific authentication, and update availability are separate. Native readiness probes make no inference request; account metadata and private workspace credential-presence checks do not import ambient credential files; missing authentication holds new work, while unknown permits an attempt. Startup account probes run after HTTP readiness; every launch still joins the same authentication gate before invoking a runtime. Runtime version checks also run after readiness, showing saved health meanwhile, and no work starts on a runtime before a current check of it answers (see [startup recovery](runtime-checks.md#startup-recovery)). Daemon-owned runtime maintenance uses user-only protected routes, verified installer ownership, stable distribution metadata, synchronous launch reservations and a separate installer worker with per-user SQLite OS locks. Updates are explicit, retain progress across navigation, preserve waiting queues and coordinate owned-daemon desktop quits/app restarts. Direct daemon construction opts out of live account/release probes for deterministic fixtures. See [docs/runtimes.md](runtimes.md) and [docs/runtime-checks.md](runtime-checks.md).

**Runtime adapter.** Implements detect(), run(context) and chat(context), supplies fallback model suggestions and optional listModels(signal) discovery for the searchable Crew settings picker, parses CLI output into validated RunResult or ChatResult values and emits progress messages. For chat turns and deep-review stages, its `tools.ts` parser normalizes the runtime's own tool calls into activity steps, matching Pitchcrew calls by server and never building a target or reason from their arguments (see [native tool activity](#native-tool-activity)). Reasoning levels reported by supported adapters appear in agent creation/settings and the conversation runtime dialog; omitted or null role reasoning uses the CLI default. Conversation overrides persist per participant and affect future chat turns, including follow-ups, without changing the stored role; routines and workflow runs use the saved role default. Codex and Claude Code can resume per-participant conversation sessions with refreshed scoped tools; other adapters reconstruct permitted history. Changed settings, membership, skills, memory or continuation summaries invalidate saved sessions. Unsupported model/level combinations are rejected before settings or runs are recorded. Native catalogs load on demand, are cached in memory for five minutes and can be refreshed explicitly; the UI labels runtime results and fallback suggestions. Demo has no models. Discovery uses only bounded native model-list operations, never starts a conversation or inference turn, never imports ambient provider credential files and remains separate from health detection. Claude Code reads its native models and supported effort levels from an isolated SDK initialization control response without sending a user message; unsupported or failed discovery retains labeled curated suggestions. Provider-specific commands and model catalogs belong only in adapters. See [docs/model-discovery.md](model-discovery.md).

Claude Code error results and Codex failed-turn events are failures even when the CLI exits zero. Reported account usage limits create a typed runtime hold, persisted in `runtime-maintenance.json`. The CLI adapter checks structured failure events and stderr for explicit quota exhaustion. A warning about approaching the limit does not hold the runtime. Explicit timezone reset dates are converted to UTC (including year rollover); time-only resets use the next occurrence in the named timezone and epoch seconds/milliseconds are accepted. Unavailable reset times remain unknown and do not trigger timed retries. Queue and Settings > Runtimes offer a user-only Retry now action that clears a hold and retries existing queued work; a subsequent quota failure holds work again. The scheduler prunes expired entries from the private store. Transient `rate_limit_exceeded` alone remains an ordinary failure, not an account hold. Installation availability stays separate from usage availability. Snapshots and external status expose the limit and reset time; external agent availability is false while limited. Runtime settings show the hold. Other runtimes remain eligible.
