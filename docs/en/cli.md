# CLI Reference

The CLI help output is the authoritative source for flags and available subcommands:

```bash
yino --help
yino <COMMAND> --help
```

## 1. Task interaction and execution

```bash
# Launch the full-screen terminal UI (TUI)
yino
yino "Explain the current workspace"

# Launch the cross-platform desktop workbench
yino desktop

# Run a single task non-interactively (scripts and automation)
yino run "Add error handling to the API"
yino run --format json "Diagnose why tests failed"

# Continue a task in the current workspace session
yino run --continue "Finish the previous task"

# Request stopping a running session
yino stop
yino stop --session <SESSION_ID>
```

Without a subcommand, positional arguments are executed as a personal-agent request in the interactive TUI. `yino run` gives explicit control over model, session, file attachments, tool allowlist, and structured output format (Text or JSON).

## 2. Configuration and environment setup

```bash
yino setup                             # Interactive setup wizard
yino setup voice --help                 # Voice configuration ([voice] section, read/write)
yino setup location --help              # Geolocation and Tencent signing key ([location] section)
yino config --help                     # Inspect configuration (get / set / validate / edit)
yino config validate                   # Validate current config.toml
yino providers                         # List configured provider status
yino models                            # List available models
yino auth --help                       # Manage authentication state and login
yino doctor                            # Full system health check
yino doctor --check runtime --fix      # Detect and auto-repair runtime environment
yino gateway --help                    # Gateway keys, QR pairing, tunneling, push (key / pair / tunnel / push)
yino gateway pair [--relay <URL>]      # Generate one-time mobile pairing QR code
yino gateway tunnel status             # Tunnel config, host fingerprint, live session stats
yino gateway push devices              # Redacted summary of registered push devices (--format text|json)
yino notify send --session <id> --title <t> --summary <s> [--status info|running|success|warning|error] [--icon <icon>] [--correlation-key <k>] [--wake | --passive] [--expires-in 1h] [--json]
yino notify list --session <id> [--limit 50] [--json]
yino notify dismiss --session <id> --notification <id> [--json]
```

`yino notify` lets scripts or external tools write task progress as notifications: by default display-only without creating a turn; `--wake` additionally triggers an independent turn. Notifications sharing a `--correlation-key` collapse into one entry on desktop and mobile, keeping the latest status. `setup` validates locally and writes configuration atomically; manual edits to `config.toml` or adjacent `.env` are reloaded automatically on the next command.

For voice providers and ASR/TTS model fields, see [Voice Capabilities](../voice.md) (中文). For mobile pairing, tunneling, and push, see [Yino Mobile](../mobile.md) (中文).

## 3. Extensions and tooling

```bash
yino mcp --help                        # Manage MCP servers (list / get / add / remove / login / logout)
yino skills                            # List loaded skills
yino skills --summary                  # Summarize loaded skills
yino lsp --help                        # LSP language services and code diagnostics
```

Tool calls are governed by the two-state `Allowed` / `Forbidden` execution permission, runtime safety boundaries, and an explicit `--tool` allowlist. Advanced capabilities such as image generation are provided on demand by Skills or connectors rather than top-level CLI subcommands.

## 4. Daemon and background service

```bash
# Service management (installer registers automatically; use these to repair)
yino daemon install
yino daemon uninstall
yino daemon start
yino daemon stop
yino daemon status                     # Quick install and run check
yino daemon restart

# Operations surface
yino daemon health                     # Internal health snapshot (leases, backlog, subscriptions)
yino daemon drain                      # Drain pending queues and stop safely
yino daemon run --root <YINO_ROOT> --config-path <CONFIG>
yino daemon attach <SESSION_ID>        # Reattach to a session event stream

# Standalone foreground HTTP gateway
yino serve --host 127.0.0.1 --port 3000
```

The daemon receives input, executes in workspace order, hosts scheduled jobs, maintains memory governance, and provides the local gateway. Background work continues to a terminal state after the client disconnects.

## 5. Automation, usage, and metrics

```bash
yino cron --help                       # Scheduled jobs (list / inspect / create / update / pause / resume / run / remove / tick / holiday)
yino cron create --name "Daily review" --schedule "0 9 * * *" --prompt "Review the repository" --wake session:<session-id>
                                       # --wake selects the session to wake after execution (session:<id>);
                                       # omit it to record the run without delivery
yino cron create --name "Work log" --schedule "workday:0 8-20 * * *" --prompt "Remind me to log hours"
                                       # Schedule fields support ranges 1-9, steps */5, range steps 9-18/2;
                                       # prefixes workday / holiday / weekend follow the Chinese calendar,
                                       # while weekday means Monday-Friday regardless of holidays
yino cron list --search review          # Fuzzy filter across job_id, name, schedule, prompt, skills, workdir, and script
yino cron list --status active          # Filter by status: active / paused / completed / removed
yino cron inspect <JOB_ID>              # Config detail, status, and the 10 most recent runs (adjust with --runs)
yino cron inspect review                # Fuzzy search: a unique match shows detail; multiple matches list candidates
yino cron tick --limit 20              # Manually advance a due scan; missed triggers during downtime are deferred, not backfilled
yino cron holiday sync                 # Fetch statutory holidays and adjusted workdays for current and next year
yino usage --period 7d                 # Token consumption and cost board for the last 7 days
yino usage audit                       # Audit log query
yino pricing --help                    # Model pricing rules and cost accounting
```

## 6. Maintenance and diagnostics

```bash
yino upgrade                           # Check and upgrade smoothly to the latest version
yino package                           # Build a portable release package
yino export --output <PATH>            # Export runtime data
yino completion bash                   # Generate shell completions (bash / zsh / fish / powershell)
yino exec <COMMAND...>                 # Execute a controlled local command
```

Yino decides on its own whether to continue existing work and manages context per workspace. Session-level inspection, deletion, export, and repair go through `yino sessions`:

```bash
yino sessions list                     # List sessions with title, last activity, and turns
yino sessions list --all               # Include archived sessions
yino sessions resume <id>              # Set the default target for --continue
yino sessions reset <id>               # Keep the session and history, start a new runtime window
```

`yino doctor --check persona` checks the health of the dynamic style engine and persona store.
