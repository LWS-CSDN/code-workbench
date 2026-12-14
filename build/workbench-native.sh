#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
revision=f2bc6d1f1ba9008803ef608ff698820fb2838dde
# Keep the plugin outside the npm project so TypeScript cannot inherit Workbench's Node globals.
cache_parent=$(cygpath -u "${RUNNER_TEMP:-${TEMP:-/tmp}}")
project_key=$(printf '%s' "$root" | git hash-object --stdin)
cache="$cache_parent/code-workbench-native/${project_key:0:12}"
# Later translations change context lines in earlier patches. Cache complete trees only.
inputs=$(git hash-object --no-filters -- package.json build/*.cjs build/*.patch build/icon.ico \
  build/cli-update/* build/native-update/* build/zh-native.json build/zh/* build/workbench-native.sh | git hash-object --stdin)
source="$cache/${revision:0:12}-${inputs:0:16}"
desktop="$source/packages/swttch-desktop"
command=${1:-build}
case "$command" in prepare|build|start|msi|test) ;; *) exit 2 ;; esac
mkdir -p "$cache"
if [[ ! -d "$source" ]]; then
  scratch=$(mktemp -d "$cache/prepare.XXXXXX")
  trap 'rm -rf "$scratch"' EXIT
  repo="$root"
  if ! git cat-file -e "$revision^{commit}" 2>/dev/null; then
    repo="$scratch/git"
    git init -q "$repo"
    git -C "$repo" fetch --depth 1 https://github.com/LWS-CSDN/code-workbench.git "$revision"
  fi
  mkdir "$scratch/source"
  git -C "$repo" archive "$revision" | tar -x -C "$scratch/source"
  git -C "$scratch/source" apply "$root/build/local-workbench.patch"
  node build/native-identity.cjs "$scratch/source"
  # Exercise first application against untouched locale catalogs before testing the patched tree.
  WORKBENCH_TEST_UPSTREAM="$(cygpath -w "$scratch/source/packages/swttch-desktop")" \
    node --test test/zh-desktop.test.cjs test/zh-chat.test.cjs >&2
  node -e 'for (const part of ["desktop","chat","native"]) require(`./build/zh-${part}.cjs`)(process.argv[1])' "$scratch/source"
  mv -T "$scratch/source" "$source"
fi
if [[ "$command" == prepare ]]; then cygpath -m "$desktop"; exit 0; fi
export CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS:-2}
export ELECTRON_SKIP_BINARY_DOWNLOAD=1
export BUILD_ENV=production
export DISABLE_AUTOUPDATER=1 SWTTCH_PLUGIN_AUTO_UPDATE=0
(
  cd "$desktop"
  # Corepack reads packageManager from the caller's directory before pnpm handles -C.
  bash "$source/scripts/build.sh" be-install
  bash "$source/scripts/build.sh" wv-install
  bash "$desktop/scripts/build.sh" install --frozen-lockfile
  bash "$desktop/scripts/build.sh" runtime-build
  pnpm run build
  if [[ "$command" == test ]]; then
    pnpm test
    pnpm run host:unit:test
    WORKBENCH_TEST_UPSTREAM="$(cygpath -w "$desktop")" node --experimental-strip-types --test \
      "$root/test/"zh-*.test.cjs "$root/test/local-workbench-start.test.cjs" "$root/test/native-update-wiring.test.cjs" \
      "$root/build/native-update/updateState.test.mjs" "$root/build/cli-update/cli-update.test.cjs"
    node scripts/build-rust-catalogs.cjs
    node scripts/prepare-tauri-runtime.cjs
    cargo test --manifest-path src-tauri/Cargo.toml --features desktop --bin swttch-desktop workbench_update::
  else
    node scripts/build-rust-catalogs.cjs
    node scripts/prepare-tauri-runtime.cjs
    pnpm exec tauri build --no-bundle
  fi
)
if [[ "$command" == test ]]; then exit 0; fi
payload=$(mktemp -d "$cache/payload.XXXXXX")
node build/stage-native.cjs "$source" "$payload"
case "$command" in
  start) "$payload/Code Workbench.exe" ;;
  msi) node node_modules/electron-builder/cli.js --win msi --x64 --prepackaged "$payload" --publish never
    version=$(node -p "require('./package.json').version")
    pwsh -NoProfile -File build/setup/build-setup.ps1 -Candidate "release/Code-Workbench-$version-x64.msi" ;;
  build) printf 'Built %s\n' "$payload/Code Workbench.exe" ;;
esac
