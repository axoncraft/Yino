# Contributing to Yino

**Read this in other languages:** [简体中文](./CONTRIBUTING.md)

Thank you for your interest in Yino. Yino is a personal agent and multi-device collaboration platform built in Rust.

---

## 1. Architecture and crate layout

Yino is a Cargo Workspace built on Rust 2024 Edition with 48 `yino-*` crates. It follows **Onion Architecture**: the core domain crate `yino-domain` depends on no CLI, TUI, provider, database, async runtime, or filesystem infrastructure. Boundaries are enforced by Cargo manifests and an architecture gate.

Layers from outside in (the authoritative list is `[workspace].members` in the root `Cargo.toml`):

```text
Entry and host layer
  yino-cli                 CLI parsing, subcommand orchestration, multi-form entry
  yino-desktop             Cross-platform desktop workbench on Tauri 2
  yino-mobile              Android / iOS remote client host on Tauri 2
  yino-client-core         Pure Rust client core shared by desktop and mobile
  yino-tui-runtime         Full-screen terminal interaction on Ratatui
  yino-launcher            Stable entry point and immutable version tree switching
  yino-daemon              Background host, gateway, and exclusive scheduling
  yino-relay               Stateless tunnel relay and signaling server
  yino-push-relay          Stateless mobile offline push forwarding relay

Application and runtime layer
  yino-agent-runtime       Agent loop, tool dispatch, subagent delegation
  yino-session-runtime     Session runtime engine and state distribution
  yino-session             Interaction, Goal, Turn persistence and domain services
  yino-eventlog            Framed, compressed session event log
  yino-memory              Markdown-card memory storage, indexing, search, and governance
  yino-memory-mmap         Safe read-only memory-mapped host
  yino-memory-simd         Cross-platform vector distance kernels (AVX2 / NEON / scalar)
  yino-apply               File edit application and safety auditing
  yino-output-filter       Tool output filtering and token savings
  yino-patch-model         Patch data model and pure computation

Protocol and domain layer
  yino-protocol            Shared cross-crate protocol and wire DTOs
  yino-prompts             System prompt templates and assembly
  yino-context-fragments   Dynamic context fragment projection
  yino-domain              Core domain models and contracts (innermost layer)
  yino-config              Config schema, loading, validation, setup transactions
  yino-env                 Runtime environment detection
  yino-persona             Persona core, state machine, and expression policy

Integration adapters
  yino-provider-transport  Provider HTTP/WebSocket transport and streaming
  yino-rustls-provider     Process-wide Rustls TLS certificate provider
  yino-mcp-runtime         External MCP client adapter and tool registration
  yino-tunnel-protocol     Zero-config tunnel Noise_IK encryption and multiplexing protocol
  yino-tunnel-host         Daemon-side tunnel host adapter
  yino-proxy               Runtime environment and system proxy discovery
  yino-geolocation         Cross-platform location capture and Amap/Tencent reverse geocoding
  yino-voice / yino-voice-bridge / yino-voice-protocol
                           Voice domain models, bridge state machine, frame protocol

Shared infrastructure
  yino-jsonl               JSONL reader/writer foundation
  yino-time                Timestamps and clock abstraction
  yino-process             Subprocess platform isolation and pipe protection
  yino-shell-assoc         System file associations
  yino-fs-walk             High-performance filesystem traversal
  yino-crypto              Encryption, hashing, and signing
  yino-display             Shared terminal and frontend display formatting
  yino-client-identity     Client identity
  yino-turn-view           Turn view model
  yino-webview2-failure    WebView2 failure diagnostics

Test support
  yino-fixtures            Test fixtures and deterministic samples
  yino-test-support        Isolated temporary artifact facility (dev-dependencies only)
```

---

## 2. Core architectural principles

1. **Onion Architecture**: domain models sit at the center and never depend on frameworks, databases, or UI.
2. **SOLID**: single responsibility, open/closed, Liskov substitution, interface segregation, dependency inversion.
3. **Two-state permission verdict**: every tool call is decided uniformly before execution, yielding either `Allowed` (execute and audit) or `Forbidden` (reject with a structured error).
4. **Single-writer boundary**: the daemon owns the main execution flow and all persistent state writes; desktop and frontend only project incremental state and dispatch commands.
5. **Path-agnostic**: never hardcode machine-specific absolute paths (user directories, drive letters, host-specific paths) in source, scripts, configs, docs, or command examples. Use relative paths or environment variables (`$HOME` / `%USERPROFILE%`).

---

## 3. Local development and quality gates

Run the full validation chain locally before committing or opening a pull request:

| Gate | Command | Notes |
|---|---|---|
| **Formatting** | `cargo fmt --all --check` | Rust source style |
| **Static analysis (incl. type check)** | `cargo clippy --workspace --all-targets -- -D warnings` | Zero warnings workspace-wide. Do not run `cargo check` separately: clippy already runs check via clippy-driver, and artifacts are not reusable across drivers |
| **Unit and integration tests** | `cargo test --workspace` | Local gate runs changed crates; CI Linux runs all, Windows/macOS run the 15 crates with platform-conditional compilation |
| **Architecture compliance** | `python tools/check-architecture.py` | Onion layering, naming consistency, ≤ 700 lines per file |
| **Docs and links** | `python tools/check-docs.py` | Zero broken Markdown links, UTF-8 without BOM, product-doc cleanliness |
| **Version consistency** | `python tools/check-versions.py` | Crate versions and Android `versionCode` share one source |
| **Desktop UI contract** | `python tools/check-ui-contract.py` | No em/en dashes, no global scroll listeners, animation and token compliance |
| **Compile-time lint allows** | `python tools/check-lint-allows.py` | Unregistered `#[allow(...)]` / `#![allow(...)]` fail; allowlist in `tools/lint-allowlist.txt` |
| **Isolated gate runner** | `pwsh -File tools/run-gates.ps1` | Runs tests and performance checks in a temporary `USERPROFILE`/`HOME` and runtime root, verifying a real daemon survives; any gate that executes code should go through this entry to avoid contending for the running daemon's lease. Fixed at 6-way build/test concurrency (8-way release builds measured 1333 MB free memory and started swapping). Performance contract is opt-in via `-Perf` |
| **Prompt cache diagnostics** | `python tools/prompt-cache-report.py --since-hours 24` | Not a gate; summarizes cached samples per session, hit rates, prefix stability, and drift. `--dir` points at any sample directory; defaults to `data/prompt-cache-metrics` under the runtime root |

**UI gate scope**: changes under `crates/yino-desktop/ui/**` and `crates/yino-mobile/ui/**` trigger only their respective side. `packages/yino-ui-core/**` is consumed by both clients, so changes there trigger both desktop and mobile `build`, `lint + test`, plus `check-ui-contract.py`.

### Desktop development and build (`crates/yino-desktop/ui`)

Build the frontend before the Rust binary:

```bash
cd crates/yino-desktop/ui
npm ci
npm run lint
npm test
npm run build
cd ../../..
cargo build -p yino-desktop --release --locked
```

---

## 4. Test isolation

`cargo test` must leave the workspace 100% clean with no leftover data:

- Always use `yino_test_support::test_temp_root()` for temporary paths; it returns a thread-exclusive isolated root with automatic cleanup.
- Point test runtime data roots at temporary directories, never inside the repository.
- Explicitly close SQLite connection pools before deleting temporary directories, to avoid Windows file-lock failures.

---

## 5. Commits and pull requests

1. **Commit messages**: clear Chinese summaries describing the core change.
2. **Secrets check**: never commit real API keys, tokens, private keys/certificates, or unredacted configs.
3. **Documentation sync**: core logic, command, or API changes must update relevant docs and `docs/skills/operate-yino/`.

---

## 6. Community and review

- **Bugs and ideas**: use the repository Issue templates. Search existing issues first and include version, affected entry point, and reproduction steps.
- **Security vulnerabilities**: do not open a public issue; use the private channel in [SECURITY.md](./SECURITY.md) (or [SECURITY.en.md](./SECURITY.en.md)).
- **Pull requests**: fill in the PR template with changes, impact, and verification evidence. PRs with failing gates do not enter review.
- **Review expectations**: focus on correctness, edge cases, cross-platform impact, and documentation consistency; authors resolve open items before merge.
- **Conduct**: all project spaces follow the [Code of Conduct](./CODE_OF_CONDUCT.en.md).

---

## 7. Branch model (trunk-based)

`master` is the only long-lived branch and must remain releasable at all times.

| Branch | Purpose | Lifetime |
|---|---|---|
| `master` | Sole integration branch, protected | Permanent |
| `feat/<slug>` | New features | Short-lived, ideally ≤ 5 days |
| `fix/<slug>` | Bug fixes | Short-lived |
| `chore/<slug>`, `docs/<slug>`, `deps/<slug>` | Maintenance, docs, dependency upgrades | Short-lived |

- All branches branch from `master`, merge back to `master`, and are deleted immediately after merge.
- `master` is protected: PRs require all three checks (`Check (ubuntu-latest)`, `Check (windows-latest)`, `Check (macos-latest)`) to pass.
- Administrator bypass is reserved for urgent build-definition fixes; routine changes go through PRs.
- Never force-push `master`; on rejection, `pull --rebase` and retry.

## 8. Commit message convention

With squash merges, the PR title becomes the final commit message:

```text
<type>(<scope>): <Chinese summary>

<Body: why, impact, verification>
```

- `type`: `feat`, `fix`, `refactor`, `perf`, `docs`, `test`, `build`, `ci`, `chore`, `revert`.
- `scope`: crate name or `ci`, `docs`, `deps`, e.g. `feat(desktop)`, `fix(agent-runtime)`.
- Summary ≤ 50 characters; no en/em dashes anywhere in the message.
- Breaking changes start the body with `BREAKING CHANGE:` and explain migration.

## 9. Release process

1. Semantic versioning; in 0.x, MINOR carries features and PATCH carries fixes.
2. Tag an annotated `vX.Y.Z` on `master`; `.github/workflows/release.yml` builds the release.
3. Tags are only accepted on `master`; tags on other branches do not publish.
4. Maintain `CHANGELOG.md` per Keep a Changelog, completing the version section before release.

## 10. Dependency upgrades

- Dependabot opens weekly PRs grouping patch and minor updates, with a cap of 3 open items per ecosystem.
- Major versions are not automated; maintainers open them explicitly with impact and three-platform results.
- Stable releases only: no `alpha`, `beta`, `rc`, `canary`, or `next`.
- PRs touching `Cargo.lock` must verify all three platform checks.
- Feature PRs must not bundle dependency upgrades.
