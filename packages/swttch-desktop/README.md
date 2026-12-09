# Swttch Desktop

Swttch Desktop is a local development workspace for Claude Code, with projects, chat tabs, nested split panels and terminals. The installed app is named **Swttch**.

The native app uses Tauri. The React frontend and Rust HTTP/WebSocket service also run in a localhost browser. Rust owns desktop persistence, accounts, settings, session synchronization, PTY terminals and process lifecycle. The existing Swttch plugin chat backend remains an external Node.js dependency.

This is an early access preview. Downloads are published at [just-swttch.com/desktop](https://just-swttch.com/desktop). Swttch sign-in is required; Google, GitHub and verified email/password use the central API. Saved accounts and existing workspaces are preserved. Commercial plan configuration and signed installation packages remain pending.

## Development

Use this package as the working directory. Install Rust, the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), Node.js 24 or later, and pnpm 10.30.1. The parent plugin checkout supplies the external chat backend and WebView. Claude Code must be installed and signed in separately.

Run builds and tests through the package wrapper:

```bash
bash ./scripts/build.sh install --frozen-lockfile
bash ./scripts/build.sh runtime-build
bash ./scripts/build.sh dev-native
```

`dev-native` builds the native binary and starts it with Vite Fast Refresh. `dev` starts the browser environment at `http://127.0.0.1:3000`, backed by the same Rust service on port 3030. Both development commands prepare the native helper used by browser file selection. Rust changes require restarting the host. The wrapper limits Cargo to two build jobs by default; `CARGO_BUILD_JOBS` can override this.

| Command | Purpose |
| --- | --- |
| `build` | Strict renderer TypeScript check and production assets |
| `host-build` | Build the Rust HTTP host |
| `host-unit-test` | Rust unit tests |
| `host-test` | Rebuild assets and host, then run shared Node/Rust behavior contracts sequentially |
| `test` | Run the preserved reference and shared frontend tests |
| `host-format` / `host-lint` | Rust formatting / Clippy with native targets |
| `tauri-bundle` | Create a development native package: macOS `.app`, Linux `.deb`, or Windows NSIS installer |
| `tauri-bundle --release` / `release-package` | Build and archive a production package with SHA-256 metadata |
| `start` | Launch the built Tauri application |
| `serve` | Build and run the production-assets Rust service for browsers |
| `migration-check --inventory-only` | Check API, reference-test fingerprints and acceptance inventory |
| `migration-check` | Check all-platform acceptance, including pending platform checks |
| `reference-dev` | Run the preserved Electron reference for comparison |

The historical `dev-electron` wrapper alias now invokes the normal native development command. Use `reference-dev` explicitly to run Electron.

## Native development bundle

```bash
bash ./scripts/build.sh tauri-bundle
bash ./scripts/build.sh start
```

The macOS output is `src-tauri/target/debug/bundle/macos/Swttch.app`. It includes the production renderer, external chat backend/WebView and a checksum-verified official standalone Node binary. Desktop business logic runs in Rust; no Electron runtime or desktop Node server is included. The current bundle requires macOS 13.5 or later. It is unsigned and unoptimized; it is not a release installer.

The app authenticates and reuses a compatible existing chat backend on port 19836, or starts its own. Quit confirmation stops only resources it owns. A conflicting or incompatible server produces a recoverable error. The shell and chat iframe share one origin while preserving the external backend’s frame policy and original message fields.

## Data and compatibility

Existing data under `~/.swttch` is preserved: SQLite schema versions through 12, device settings, projects, session metadata, workspace records and encrypted member sessions. SeaORM entities and repositories provide Rust database access. Original and unknown agent fields remain intact. Project import reads `~/.claude-code-gui/entities/project/projects.entity.jsonl` without modifying that source.

Each panel owns its tabs and selection. Chats and PTY terminals stay mounted while tabs are switched or panels are split. Restored records exclude pairing codes and process IDs. Browser sessions use the same service and OS file-selection helper as the native app.

Useful environment overrides include `SWTTCH_DESKTOP_HOME` for isolated data, `SWTTCH_BACKEND_PORT` for a separate chat backend, `SWTTCH_RUNTIME_DIR` / `SWTTCH_WEBVIEW_DIR` for external runtime assets, and `SWTTCH_NODE_EXECUTABLE` for a specific Node executable. `SWTTCH_DEV_PORT` and `SWTTCH_PORT` control development ports. Never expose the local service to a public interface.

## Plugin runtime updates

Packaged apps check the latest stable [Swttch plugin release](https://github.com/Swttch/swttch/releases) before starting an owned chat backend. The standalone runtime is checked against the SHA-256 digest published by GitHub, extracted with bounded sizes and safe paths, and atomically installed under the desktop data directory. The bundled Node executable stays unchanged. Updates are checked every six hours while the app runs and take effect on the next backend/app start, preserving active conversations. An unavailable network keeps the bundled or cached runtime. A new runtime that fails startup is rejected and the bundled runtime is used instead. A reused backend owned by another app is never replaced or stopped.

Set `SWTTCH_PLUGIN_AUTO_UPDATE=0` to disable runtime updates. Development/reference hosts without a packaged runtime manifest do not check online. This updates the external chat backend and WebView; JetBrains manages the plugin installed inside its IDE separately.

## Release builds

The native release workflow runs on separate GitHub runners for macOS, Windows and Linux. It pins the parent plugin source used for compilation, runs the preserved reference tests and shared contracts, and archives optimized native packages with SHA-256 checksums. A successful build does not establish interactive OS workflow or signing/notarization acceptance. Only artifacts actually published in a release are linked by the website.

## Verification and documentation

The [migration inventory](docs/tauri-migration-status.json), [migration guide](docs/tauri-migration.md), and [validation record](docs/tauri-validation.md) distinguish shared contracts, actual native/browser observations and outstanding checks. The 0.1.3 Windows and Linux installers each passed 24 native workflow steps, including OS drops, CLI/file tools, terminals and quit/restart restoration. Actual AppKit drops through the shipped macOS executable and bridge passed in a fixture document; this is separate from a complete React workflow. Authentication/model services in these hosted checks use deterministic local fixtures. Publisher signing and Apple notarization remain outstanding.

- [Core principles](docs/core-principles.md)
- [Design system](DESIGN.md) and [UI playbook](docs/design-playbook.md)
- [Workspace panels](docs/workspace-panels.md), [terminal tabs](docs/terminal-tabs.md), and [session synchronization](docs/session-source-sync.md)
- [Settings verification](docs/settings-effect-verification.md) and [settings parity](docs/settings-parity-2026-11-26.md)

Licensed under the [GNU Affero General Public License v3.0](LICENSE), matching the Swttch plugin.
