# Background service

Routines run only while a Pitchcrew daemon is open. The background service starts the production daemon when you log in, so scheduled scans, reviews and other routines run without a terminal or a desktop window.

The service runs as your user, listens on 127.0.0.1 only and never needs administrator rights. It uses the operating system's own per-user service manager and no extra software.

## Install from Settings

Open **Settings > Local data** and press **Install background service**. Pitchcrew builds the production UI if it is missing, then registers the per-user service using this workspace's resolved data folder and port. Packaged apps already include the production UI. The button shows progress, reports installation failures and refreshes the service state when finished. Installation runs only when requested; opening Settings never installs it.

If the service is installed for another workspace, **Use for this workspace** moves it to the current folder and port. There is one service per user. An existing daemon continues running while the newly installed service waits for it to stop.

## Install from a terminal

- Build the UI with `bun run build`. The service runs the built UI without `--dev`, so Demo and example loading are not available in it.
- Give each agent a real runtime in Crew. Production agents start paused.
- If you use your own data folder or port, set `PITCHCREW_HOME` and `PITCHCREW_PORT` in the shell before you install. Install saves the resolved folder and port in the service definition.
- Run the commands in the Pitchcrew checkout. The definition uses absolute paths to the current Bun executable and this checkout. Run `bun run service install` again after you move the checkout or change Bun versions.

For a service installed before the Bun migration, run `bun run service install` from the updated checkout to bind its next start to Bun. Existing Node-based definitions remain compatible with the retained Node helper and loader; updating the definition preserves the data folder and applies the existing service restart rules.

## Commands

| Command                     | What it does                                                                     |
| --------------------------- | -------------------------------------------------------------------------------- |
| `bun run service install`   | Writes and registers the service, then starts the daemon                         |
| `bun run service status`    | Shows whether it is installed, starts at login and is running; `--json` for data |
| `bun run service start`     | Starts the background daemon now                                                 |
| `bun run service stop`      | Stops the background daemon until your next login or `bun run service start`     |
| `bun run service logs`      | Prints recent log lines; `--lines 500` shows more                                |
| `bun run service uninstall` | Stops the daemon and removes everything install created                          |

Install is safe to run again. With the same settings it leaves a running daemon alone. With new settings, such as another port, it rewrites the definition and restarts the daemon. There is one background service per user account, so installing for another data folder moves the service there.

Uninstall removes the service definition, the Task Scheduler file and the service logs in `background-service` inside the data folder. Your board, profile, chats and packets stay.

Settings > Local data shows whether the service is installed and running, whether it started the daemon you are using, and an installation button. Status, logs and removal commands remain available to run in a terminal.

## How it runs on each system

### Windows

Install registers a Task Scheduler task named `Pitchcrew` with `schtasks /Create /XML`. Its logon trigger and principal name only your account, with a limited token and the interactive logon type. Task Scheduler accepts that task without administrator rights, and the daemon runs in your logon session with your usual environment and sign-ins.

Task Scheduler is used because it is the built-in per-user mechanism that can start a program at logon and restart it after a failure. A Windows service needs administrator rights. The Run registry key and the Startup folder cannot restart a daemon that stops.

- The action runs `conhost.exe --headless` with Bun, so no console window opens.
- The task restarts after a failure every minute, up to 999 times. It has no time limit and runs on battery power.
- Task Scheduler expands `%NAME%` in arguments, so install refuses paths that contain a percent sign.
- The task definition is saved as `background-service\pitchcrew-task.xml` in the data folder.
- `bun run service stop` ends the task. If the daemon does not exit within ten seconds, it is stopped directly.

### macOS

Install writes `~/Library/LaunchAgents/local.pitchcrew.daemon.plist` and loads it with `launchctl bootstrap gui/<uid>`.

- `RunAtLoad` starts the daemon at login. `KeepAlive` restarts it after a failed exit, at most every 30 seconds.
- `bun run service stop` unloads the agent with `launchctl bootout`. It loads again at your next login.
- launchd output goes to `background-service/launchd.log` in the data folder. It holds startup errors and is emptied when it passes 5 MB.
- macOS may show a "Background items added" notice. The item can be turned off in System Settings > General > Login Items.

### Linux

Install writes a systemd user unit to `~/.config/systemd/user/pitchcrew.service`, or under `$XDG_CONFIG_HOME` when it is set, and enables it with `systemctl --user enable --now`.

- `Restart=on-failure` restarts the daemon 30 seconds after a failure.
- User services run while you are logged in. To keep the daemon running after you log out, run `loginctl enable-linger`. Some systems ask for approval for that command; it is optional.
- Startup output before the daemon log opens is kept by the journal.

## Environment

launchd and systemd start services with a short default `PATH`. On macOS and Linux, install copies the `PATH` of the shell you install from, with the Bun folder first and package-script folders such as `node_modules/.bin` removed, so runtime CLIs can be found. Windows tasks use your normal environment.

The Bun daemon still needs genuine Node for workers whose V8 heap limits protect document and database processing. Standalone installations resolve their bundled Node helper directly; source installations resolve Node from the saved `PATH`. Keep Node available there when starting the service after login.

No other variable is copied into a service definition. Provider API keys stay out of it:

- A runtime that reads an API key from the environment needs the variable in the service manager's environment, or the CLI's own sign-in.
- Enter a Google Desktop OAuth client in **Connect Google Workspace** instead of `PITCHCREW_GOOGLE_CLIENT_ID`.
- `PITCHCREW_SEED_SKILLS=0` does not apply to the service. It loads missing starter skills like a normal start.

## One daemon per data folder

A daemon writes `daemon.lock` to its data folder while it runs. A second daemon for the same folder refuses to start before it opens the board, so it cannot mark the first daemon's runs as interrupted. A daemon also refuses a port where another Pitchcrew daemon answers. A lock left by a crash or a restart is replaced automatically. On a versioned Windows installation the lock also records the payload version, so a launcher that rolled back an update stops only the failed trial's daemon, even before it answers. A separate empty `daemon-lock.sqlite` file uses SQLite's operating-system locks to serialize competing claims and releases; it contains no board data, and a crash releases its lock automatically.

## Board lease

Before reading any board file, startup takes the board lease: the write lock of a separate, empty `board-lease.sqlite` in the data folder (`orchestrator/src/background/board-lease.ts`), held until the board closes. Unlike `daemon.lock`, it cannot be reclaimed from a live owner whose health stopped answering, and the operating system releases it when the owner dies. An interactive start refuses at once (`BoardLeaseBusyError`) while another process holds it; the background service waits, checking every 500 ms, and a stop ends the wait. The storage migration, startup recovery and the crew all run under it, so two processes never migrate or open one board at the same time. The lease is released only after the board has closed: a board setup, crew construction or startup step that fails after the board opened closes it first. Shutdown closes HTTP, stops remote access and closes the crew in turn, each even when an earlier step failed, and reports the first failure. Once the crew has closed the board, the lease and `daemon.lock` are released even if HTTP or remote access cleanup failed; that error is still reported, and a later close repeats only the cleanup. If crew shutdown fails (runs that did not stop), the lease and `daemon.lock` stay held until the process exits or a later close succeeds; a failed start whose board cannot be closed keeps both until the process exits.

## Startup and health

The command-line daemon takes `daemon.lock`, then listens on its port before it loads the server. Until it is ready, `/api/health` answers `ready: false` with the current boot phase (`loading`, `board`, `recovery`, `routes`; later work such as a storage migration can report its own phase with a `detail` and a `progress` from 0 to 1 that only rises), every other API answers 503 with `Retry-After: 1`, and other pages get a data-free page that refreshes every second. The early listener binds 127.0.0.1 only and applies the same Host, Origin and `Sec-Fetch-Site` checks as the app; sessions and run capabilities start with the app, which adopts the same listener. Health also reports the daemon's process ID, so a caller that started it can tell it from another daemon on the same port; the session-protected `/api/session` reports it only to a session this daemon issued, which ties that session to it. When ready, health reports `ready: true` and the app version. A failure during boot reports `failed` (below), then closes the listener and releases the lock. A stop during boot cancels initialization, which checks for it after its first yield and before the app adopts the listener, and waits up to 10 seconds for it to close the board before the listener closes and the lock is released. An initialization that has not settled by then may still own the board: the daemon closes the listener and exits without releasing the lock, and the next daemon replaces the lock of the exited owner. Long boot work must give the event loop a turn at least every 200 ms so health keeps answering. A service daemon logs each phase change, with its duration and last detail, to `daemon.log`.

A format-0 board migrates once, in the `migration` phase between `board` and `recovery` (see [Event log](event-log.md#storage-migration)). Its details are Preparing, Reading, Copying events, Copying records, Building indexes, Checking, Finishing and Switching, and its progress rises with every batch of about 50 ms, so the launcher's no-progress deadline holds however large the board is. It ends with `Board compacted: X MB → Y MB. The previous file is kept at <path> until <date>.` or `Storage update skipped: <reason>. Pitchcrew will retry at the next launch` (or `after the next update`); a skip still starts on the unmigrated board. That line stays as the `detail` of `recovery`, `routes` and the `ready` phase that the ready health answer carries, so a launcher whose poll skips straight to ready still receives and reports it. A stop during the migration removes its candidate and leaves the original board. When startup fails after the early listener is up and before the app serves (a board in a state it must not guess about, a newer board format, or a failure during recovery or route registration), the listener stays with startup and health answers phase `failed` with the message to every caller for 15 seconds before the daemon exits; an unrelated health probe cannot consume it, and the desktop launcher reports that message instead of a timeout. Restoring the pre-migration backup needs the service stopped first (`bun run service stop`).

The desktop launcher reuses a daemon that is still booting and never starts a second one. It allows 120 seconds for a first answer, then fails only after 120 seconds without progress (a new phase or rising progress), and fails at once when a daemon it spawned exits. Its sleeps and health probes end by the deadline, and an answer that arrives after it does not count. A health answer without `ready` (an older daemon) counts as ready.

Installers run the bundled runtime (see [CI and packaging](ci-and-packaging.md#bundled-runtime)). The login service still starts `runtime/packages/orchestrator/src/cli.ts`, now a forwarder to `dist/cli.js`, so installed tasks and pasted MCP configurations keep working. On Windows that forwarder belongs to the stable shell and starts the version named in `resources\versions\state.json` (see [App updates](app-updates.md#side-by-side-updates-on-windows)), so the task's executable, arguments and working folder stay byte-identical across side-by-side updates; the daemon of a versioned payload reports the shell's paths when it renders the task. A daemon or MCP server started from the bundle sets `PLAYWRIGHT_BROWSERS_PATH` to the installer's `browsers` folder (beside the runtime, or the shared `resources\browsers` of a versioned Windows install) when it is unset, so a service-run daemon finds the bundled Chromium.

The background service waits instead of failing. It checks every 15 seconds and starts as soon as the other daemon stops. `bun run service status` reports that it is waiting.

## Desktop window

`bun run desktop` and `bun run desktop:prod` reuse a running daemon, including one started by the service. When no daemon is running and the service is installed for the same data folder and port, the launcher starts the service and waits for it. Otherwise it starts its own daemon.

The launcher stops only a daemon it started itself. Closing the window never stops the background service. While the service runs, `bun run desktop` shows the production daemon, so Demo is not available.

On daemon startup, independent installer-ownership checks for saved runtime-update controls overlap; readiness still waits for all of them and for interrupted-work recovery. This applies to desktop-owned and service-owned daemons. See [startup recovery and its offline benchmark](runtime-checks.md#startup-recovery).

## Logs

The service daemon writes to `background-service/daemon.log` in the data folder. When the file reaches 5 MB it moves to `daemon.log.1`, replacing the older copy, so the logs use at most about 10 MB. `bun run service logs` prints the newest lines from both files.

## Troubleshooting

Start with `bun run service status` and `bun run service logs`.

- **"Build the UI first"**: run `bun run build`, then install again.
- **The service waits for another daemon**: close the other daemon, for example a `bun run start` terminal. The service starts within 15 seconds.
- **A runtime is unavailable only in the service**: reinstall from a shell where the CLI runs, so `PATH` includes it.
- **It stopped after a Bun upgrade or a moved checkout**: run `bun run service install` again.
- **To see startup errors directly**: run `bun run service stop`, then `bun run start` with the same `PITCHCREW_HOME` and `PITCHCREW_PORT`.

### Windows

- Open Task Scheduler, select **Task Scheduler Library > Pitchcrew** and check **Last Run Result** and **History**. History can be turned on from the Actions pane.
- `schtasks /Query /TN Pitchcrew /V /FO LIST` prints the task in a terminal.
- If `schtasks /Create` is refused, an administrator policy may block scheduled tasks for your account. Start Pitchcrew with `bun run start` instead.
- If a console window appears at login, your Windows build may not support `conhost --headless`.

### macOS

- `launchctl print gui/$(id -u)/local.pitchcrew.daemon` shows the state, process and last exit code.
- If it never starts at login, check that it is allowed in System Settings > General > Login Items.

### Linux

- `systemctl --user status pitchcrew.service` and `journalctl --user -u pitchcrew.service` show the state and startup output.
- "Failed to connect to bus" means there is no systemd user session, as in some containers and WSL setups without systemd. Turn on systemd for the session or use `bun run start`.

## Limits

- The service does not wake a sleeping computer. Routines that come due while it sleeps follow the usual rules: repeats coalesce into one overdue run.
- Automated tests check the generated definitions and commands against a simulated service manager. They never call schtasks, launchctl or systemctl.

## Runtime CLI maintenance

Runtime checks and updates appear in Settings > Runtimes. A service-owned daemon continues an explicitly requested runtime update after the desktop closes; an owned desktop daemon defers quitting until maintenance finishes. Stopping the service or a forced daemon shutdown interrupts its owned installer worker. On restart, Pitchcrew reconciles unfinished maintenance and rechecks the CLI before releasing held work; it never replays an installer automatically.

A surviving installer does not prevent daemon startup or initial crew creation. Its runtime stays represented as unavailable until checked by this daemon, and remains held with Update disabled while the worker survives. See [restart recovery](runtime-checks.md#verification-and-restart-recovery).

## Contributor rules

**Background service.** `bun run service install|uninstall|status|start|stop|logs` (orchestrator CLI, `src/background/`) registers one per-user service that runs the production daemon (`--service`, built UI, never `--dev`) headless on loopback at login: a Task Scheduler task with a current-user logon trigger, limited token, `conhost --headless` action and restart on failure on Windows; a `gui/<uid>` LaunchAgent with RunAtLoad and KeepAlive on macOS; a systemd user unit with Restart=on-failure on Linux. No elevation. Definitions bake absolute Bun-executable and checkout paths, the resolved data folder and port as `--home`/`--port` arguments, and on macOS/Linux only a cleaned PATH; provider keys and other variables are never copied. Install is idempotent and restarts only for changed definitions; uninstall removes the definition, task file and logs. Service logs rotate at 5 MB under `background-service/` in the data folder. Platform logic goes through an injectable `ServiceHost`; tests use a simulated service manager and never call schtasks, launchctl or systemctl. A daemon claims `daemon.lock` in its data folder before opening the board and refuses a second daemon for that folder or a port where Pitchcrew answers; stale locks from crashes, restarts or reused process IDs are replaced. A service daemon waits and retries instead. `/api/health` reports `service`; the desktop launcher reuses running daemons, starts a matching installed service, and stops only a daemon it spawned. Settings > Local data shows service state and a user-only installation button through session-protected routes; installation builds the production UI if missing, uses the daemon’s resolved data folder and port, coalesces concurrent requests and reports failures for retry. Status, logs and removal retain CLI commands. See [docs/background-service.md](background-service.md). Claims and releases of daemon.lock are serialized using a separate empty daemon-lock.sqlite file; operating-system locks release automatically after a crash.
