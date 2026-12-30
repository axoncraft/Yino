# Quick Start

This guide gets Yino installed, configured, and running its first task in a few minutes.

## 1. Install

### One-line official installer (recommended)

**Windows (PowerShell)**:

```powershell
irm https://raw.githubusercontent.com/axoncraft/Yino/master/scripts/install.ps1 | iex
```

**macOS / Linux**:

```bash
curl -fsSL https://raw.githubusercontent.com/axoncraft/Yino/master/scripts/install.sh | sh
```

The installer automatically:

1. Deploys the immutable binary version tree to `~/.yino/bin`;
2. Configures a stable launcher and adds it to `PATH`;
3. Installs and starts the per-user daemon service (on Windows, registers scheduled task `YinoDaemon` for boot persistence and crash recovery);
4. Initializes default config and Soul persona files without overwriting existing user files.

### Build from source

For local development or custom builds:

**Windows (PowerShell)**:

```powershell
.\scripts\install-from-source.ps1
yino --version
```

**macOS / Linux**:

```bash
./scripts/install-from-source.sh
yino --version
```

Source installation builds release binaries, builds the frontend, replaces the current version directory, and restarts the daemon. When desktop components are installed, the script closes the running desktop app before replacement and reopens it through the stable launcher; on Windows elevation applies only to service installation and the window still runs as the logged-in user, while macOS/Linux launch only when a graphical session is present.

#### Install by component

`scripts/install-from-source.ps1` accepts `-Components` with `backend`, `desktop`, or `all` (comma-separated; default `all`):

```powershell
# Backend only: register and start the daemon, no desktop binaries or shortcuts
.\scripts\install-from-source.ps1 -Components backend

# Desktop only: no daemon registration, no config.toml, no background service
.\scripts\install-from-source.ps1 -Components desktop
```

`-BinariesOnly` has been removed; use `-Components backend` instead. The stable launcher and `current.json` are installed for every component combination.

#### Must run in an independent process tree

The installer stops the daemon and replaces binaries in the version directory. If it runs inside Yino's own process tree (for example, from an Yino session's integrated terminal or the agent's shell tool), stopping the daemon kills the installing process and leaves a half-installed machine (old binaries, daemon stopped, new binaries in `.staging`). Both source installers walk the parent process chain and refuse to run if an `yino`, `yino-desktop`, or `yino-launcher` ancestor is found. Open a separate terminal window or launch from Task Scheduler instead; normal terminal installs are unaffected.

#### After desktop-only install

Without a backend, first launch shows a four-step wizard: choose a mode (local install / connect to a remote machine), probe locally or test the remote connection, write a connection profile, and switch. The wizard can be skipped; the panel then shows as disconnected and can be completed later in **Settings › Connection**.

## 2. Configure

```bash
yino setup
```

The wizard walks you through:

- Choosing a default model provider (OpenAI, Anthropic, DeepSeek, Ollama, etc.);
- Configuring an API key, stored isolated in `~/.yino/.env`;
- Generating a gateway token used to authenticate desktop, mobile, and external integrations.

See [Configuration](../configuration.md) (中文) for all options.

## 3. Choose an interface

### A. Desktop workbench

```bash
yino desktop
```

On first open, if the backend config exists and the gateway is reachable, Yino connects directly; if config exists but the gateway is unreachable, it still enters the main UI as disconnected (use **Start background service** or **Retry connection**); if config is missing, the four-step wizard appears. See [Yino Desktop](../desktop.md) (中文).

### B. Phone and tablet (Yino Mobile)

Generate a one-time pairing QR code on your computer:

```bash
yino gateway pair --label "My Phone"
```

Scan the code or paste the pairing link in Yino Mobile to redeem a dedicated device key and run a connectivity check; you can also enter a LAN or public encrypted address directly in the **Direct Address** tab. Once connected, phone and desktop share the same session history, goals, and memory. With tunneling enabled, the payload includes the host public-key fingerprint and relay address, so no public IP is needed. See [Yino Mobile](../mobile.md) (中文).

### C. Terminal full-screen TUI

```bash
yino "Analyze the core architecture and main dependencies of this repository"
```

See [Terminal TUI](../tui.md) (中文).

### D. Headless CLI

```bash
yino run "Check Cargo.toml dependencies and report potential security risks"
```

Ideal for quick one-shot runs, scripts, and CI/CD pipelines.

### Enable voice

Desktop and mobile both provide continuous voice entry. On first use, configure the input device, foreground model, and voice provider in desktop **Settings › Voice**, or run:

```bash
yino setup voice
```

Once ASR and TTS products are configured, voice is ready with no master switch; saving config or keys takes effect immediately. See [Voice Capabilities](../voice.md) (中文).

## 4. Continue tasks and check system health

```bash
# Continue from the previous session
yino run --continue "Finish the remaining test cases"

# Run full system diagnostics
yino doctor
```

For all commands and flags, see the [CLI Reference](./cli.md) or run `yino --help`.
