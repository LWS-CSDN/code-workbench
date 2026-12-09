---
name: swttch-desktop-settings-parity
description: Audit current Swttch plugin settings against Swttch Desktop, integrate missing controls through the existing backend and scoped native settings, and verify their real effects. Use for repeated plugin-to-Desktop settings sync, including added, removed, nested, or changed settings.
---

# Swttch Desktop settings parity

Locate the independent Desktop checkout (normally packages/swttch-desktop inside claude-code-gui-jetbrains). Read its AGENTS.md, settings conventions, private backlog and current parity/effect records. Follow the current user's scope: the established default is Desktop changes only, with plugin/common backend source read-only and paid entitlement integration deferred. Do not infer entitlement support from the backend's license flag.

## Find the actual delta

Use the current plugin source, not the dated verification report, as the inventory:
- backend/src/core/features/settings.ts: defaults, validation and migration-only keys.
- webview/src/types/settings.ts: GUI types, nested VoiceSettings, reading catalogs.
- webview/src/pages/SettingsPage: actual controls, prerequisite checks, package lifecycle actions and native key routing.
- webview/src/types/claude-settings.ts: plugin-supported native schema and PermissionsConfig.
- Consumer code: determine whether each value is actually read, its scope, overrides and whether it requires a new process.

Run from Desktop:
```bash
bash ./scripts/build.sh settings-audit
```

The read-only inventory checks GUI top-level and nested keys, retired controls, simple default drift, native schema keys and permission fields. It does not establish rendered controls or runtime effects. Review the printed results and source: defaults/type declarations alone can omit management actions or newly introduced nested structures. Extend inventory extraction when a new structure appears; do not silence a failure by inventing a host-only exclusion.

Compare src/chat-settings-catalog.mjs and src/chat-settings-coverage.mjs with the real Desktop components. Record a concrete consumer, native control, internal/migration reason, host restriction, or explicit deferred entitlement for every key. Delete retired controls and adjust defaults and ranges.

## Integrate through the existing ownership boundaries

GUI settings belong to CCG's GET_SETTINGS/SAVE_SETTINGS protocol. Extend the catalog, closed SettingItem components, translation extraction and existing query cache; do not create parallel Desktop preference storage. Appearance and Notifications remain independent menus. Preserve shared server state in TanStack Query and drafts in local state.

Native Claude Code settings remain under Claude Code with the existing global/project scope, inheritance/reset badges, raw JSON paths and current official key references. Use the provider field helpers; preserve sibling keys, other models and unknown fields when editing nested objects. Distinguish per-model effort overrides from the fallback effortLevel. A native preference being accepted does not imply the current SDK/model supports the feature.

Package installation/removal, account management, privacy, tunnels and OS actions delegate to their original APIs. Add narrowly allowlisted REST adapters under existing member-session, origin and CSRF checks. Preserve original raw fields/errors and operation timeouts. Keep explicit install/remove confirmations in the UI. Never implement a second package installer, weaken SAMEORIGIN, or expose the shell port as the tunnel target.

## Verify observable effects

Write the smallest behavior regression and observe its intended failure before implementation. Use:
```bash
bash ./scripts/build.sh test
bash ./scripts/build.sh build
```

Verify controls in the real localhost Desktop UI. Use an isolated Desktop profile, GUI OS-home path and native configuration: CLAUDE_CONFIG_DIR alone does not isolate GUI settings.js. A fixture member identity must be labeled; renderer/backend/CLI effects must use the actual runtime. Synthetic transcripts may verify rendering and windowing, not real CLI execution.

For each delta check UI action → original request → effective setting → actual consumer. Examples:
- font families: real chat/code computed styles; default reset.
- windowing/page sizes: real history requests and rendered retention, not just saved numbers.
- transcript view: actual bubble/tool/thinking presentation, respecting session overrides.
- MCP areas: fresh CLI's attachment/tool set; settings do not retrofit existing processes.
- read aloud: account defaults and language/voice consistency, then actual service/audio behavior when available. Saved preferences are not proof of sound.
- native keys: scoped file and effective runtime consumer; distinguish transport, launch flags, visible effects and unavailable features.

Do not overwrite user config to create a test or copy credentials into fake accounts. Leave external/public exposure, microphone and consequential package actions within current authorization. Prefer a short necessary UI check over continuous capture, and stop capture tools and owned fixtures when done. Preserve unrelated processes and the user's actual Desktop.

Record PASS, PARTIAL, FAIL, runtime-unavailable and unverified separately. Keep older dated evidence as historical evidence. Update docs/settings-parity.md and a dated effect audit with exact scope, commands and remaining limits; do not carry historical passes forward as fresh verification. Keep private investigation paths and task bookkeeping out of public product claims.

Commit completed Desktop work according to the checkout's rules, exclude unrelated changes, and record evidence in the private backlog. Do not mark an incomplete audit or parent task complete. Report plugin source status and whether the actual app is running the new code.
