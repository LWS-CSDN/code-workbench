#!/usr/bin/env bash
# Compatibility entry point; desktop commands are defined in package.json.
set -euo pipefail
export CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS:-2}
if [[ $(uname -s) == Darwin ]]; then export MACOSX_DEPLOYMENT_TARGET=${MACOSX_DEPLOYMENT_TARGET:-13.5}; fi
ROOT=$(dirname "$(dirname "$(realpath "$0")")")
COMMAND=${1:--h}
if (($#)); then shift; fi
case "$COMMAND" in
  install) pnpm --dir "$ROOT" install "$@" ;;
  migration-check-macos) pnpm --dir "$ROOT" run migration:check:macos "$@" ;;
  migration-check) pnpm --dir "$ROOT" run migration:check "$@" ;;
  host-format) pnpm --dir "$ROOT" run host:format "$@" ;;
  host-lint) pnpm --dir "$ROOT" run host:lint "$@" ;;
  native-ui-cli) [[ "${GITHUB_ACTIONS:-}" == true ]] || { echo "Disposable runner required" >&2; exit 1; }; npm install --prefix "$ROOT/artifacts/native-ui/cli" @anthropic-ai/claude-code@2.1.337 ;;
  native-ui-guards) node --test "$ROOT/test/contracts/native-ui-runner.test.cjs" ;;
  native-ui) node "$ROOT/scripts/native-ui/run.cjs" ;;
  native-ui-macos-drop) node "$ROOT/scripts/native-ui/macos-drop.cjs" ;;
  installed-smoke) node "$ROOT/scripts/probe-installed-app.cjs" ;;
  host-smoke) node "$ROOT/scripts/probe-rust-host.cjs" ;;
  host-build) pnpm --dir "$ROOT" run host:build "$@" ;;
  host-unit-test) pnpm --dir "$ROOT" run host:unit:test "$@" ;;
  host-test-focused) pnpm --dir "$ROOT" run host:test:focused "$@" ;;
  host-test) pnpm --dir "$ROOT" run host:test "$@" ;;
  host-serve) pnpm --dir "$ROOT" run host:serve "$@" ;;
  release-package) pnpm --dir "$ROOT" run release:package "$@" ;;
  tauri-icons) pnpm --dir "$ROOT" exec tauri icon "$ROOT/assets/app-icon.png" --output "$ROOT/artifacts/native-icons" ;;
  tauri-runtime) pnpm --dir "$ROOT" run tauri:runtime "$@" ;;
  tauri-bundle) pnpm --dir "$ROOT" run tauri:bundle "$@" ;;
  tauri-check) pnpm --dir "$ROOT" run tauri:check "$@" ;;
  tauri-dev-build) pnpm --dir "$ROOT" run tauri:dev:build "$@" ;;
  rust-dev) pnpm --dir "$ROOT" run rust:dev "$@" ;;
  rust-dev-browser) pnpm --dir "$ROOT" run rust:dev:browser "$@" ;;
  tauri-dev) pnpm --dir "$ROOT" run tauri:dev "$@" ;;
  build) pnpm --dir "$ROOT" run build "$@" ;;
  runtime-build) pnpm --dir "$ROOT" run runtime:build "$@" ;;
  settings-audit) node "$ROOT/scripts/settings-inventory.cjs" "$@" ;;
  test) pnpm --dir "$ROOT" test "$@" ;;
  dev) pnpm --dir "$ROOT" run dev:browser "$@" ;;
  dev-native) pnpm --dir "$ROOT" run dev "$@" ;;
  reference-dev) pnpm --dir "$ROOT" run reference:dev "$@" ;;
  dev-electron) pnpm --dir "$ROOT" run dev "$@" ;;
  serve) pnpm --dir "$ROOT" run serve "$@" ;;
  start) unset ELECTRON_RUN_AS_NODE; pnpm --dir "$ROOT" start "$@" ;;
  -h|--help) echo "Desktop commands: host-build | host-test | host-serve | tauri-check | tauri-dev | migration-check. Use pnpm scripts: settings-audit | install | run build | run runtime:build | test | run dev | run dev:browser | run serve | start" ;;
  *) echo "Unknown command: $COMMAND" >&2; exit 1 ;;
esac
