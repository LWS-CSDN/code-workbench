# Tauri migration

The approved port replaces the Electron shell and desktop-specific Node service with Tauri and Rust. React and the external plugin chat backend remain shared. Both native and browser entry points use the Rust HTTP/WebSocket service. The behavioral reference is commit `e69dfb0`.

## Implemented boundary

- Rust HTTP hosting, shell deep links, original-data HTTP/WebSocket transport and SSE updates.
- SeaORM SQLite repositories, compatible schema upgrades, project hierarchy/import/order, settings and workspace restoration.
- Encrypted member sessions, OAuth device and email authentication, entitlement authority, provider account/usage readers and cache behavior.
- Scoped plugin settings, package/tunnel/native settings adapters, diagnostics and catalog generation.
- Authenticated backend identity and reuse, owned-child startup/shutdown, pairing, recovery and real PTY terminals.
- Native window/menu/quit handling, single-instance activation, file/directory selection, external navigation and file-drop transport.
- A relocatable macOS development bundle containing the external plugin runtime, WebView and standalone Node.

Normal `start`, `dev`, `dev:browser`, and `serve` commands now target Tauri/Rust. Electron, desktop Node files and their JavaScript native dependencies remain development-only references for reproducible comparison. They are excluded from the native runtime package. The production renderer remains React/TypeScript.

## Tests and acceptance

Run every build/test through `bash ./scripts/build.sh`. `host-test` builds current assets and the Rust binary before executing sequential black-box contracts against the reference and Rust. The fixtures use isolated SQLite files, fake authenticated plugin transport, temporary member/provider endpoints and real PTYs. They do not install packages globally, create public tunnels or authenticate real test users.

`tauri-migration-status.json` inventories 55 API constants, 49 fingerprinted reference suites and 21 acceptance areas. Fingerprints detect changed scenarios within reference files. The message-page default assertion in one suite was explicitly reviewed and updated for the current upstream key; the ledger records that change. An entry’s evidence identifies its contract or shared-code assessment; it does not imply every possible platform or UI action was observed.

`migration-check` requires all areas, including every platform. `migration-check --platform=darwin` scopes only the native OS workflow entries; all shared requirements still apply. Unknown platforms fail. This scoped check cannot hide an incomplete shared API or native integration. Pending entries must remain visible, and a failing check must never be reported as acceptance completion.

Most port behavior and regression fixes were developed through observed Red → Green runs, including API hosting/persistence, original metadata, GUI command discovery, file selection and logout authorization. Some additional coverage was written after implementation, including the delegated package/tunnel and email-recovery cases and two native bridge VM cases. Those checks are not retrospectively labeled TDD.

See [the validation record](tauri-validation.md) for actual native/browser observations and limits. Final 0.1.3 Windows/Linux installers passed their 24-step native workflows with local member/model fixtures. Actual OS drops passed over Windows OLE, Linux Xdnd and macOS AppKit. The additional macOS check uses the exact shipped executable and bridge with a fixture document, rather than claiming a new complete React workflow. The migration acceptance inventory passes; publisher signing and Apple notarization remain separate outstanding distribution work.

## Reproduction

```bash
bash ./scripts/build.sh test
bash ./scripts/build.sh host-test
bash ./scripts/build.sh host-unit-test
bash ./scripts/build.sh host-lint
bash ./scripts/build.sh tauri-bundle
bash ./scripts/build.sh start
```

Use `SWTTCH_DESKTOP_HOME` with an isolated copy when checking existing data. Development validation must not migrate or reset the user’s live database. Keep the historical implementation until the remaining acceptance checks are complete.
