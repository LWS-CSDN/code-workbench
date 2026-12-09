# Desktop settings parity — 2026-11-26

This refresh compares current local plugin source with Desktop. It extends the historical [inventory](settings-parity.md) and [November 8 effect audit](settings-effect-verification.md). Historical passes are not fresh verification.

## Inventory and implementation

All 62 GUI top-level source keys are accounted for. Desktop exposes 50 GUI controls, including four deferred paid controls. Host-only fields, migration markers and per-session derived state have explicit dispositions in src/chat-settings-coverage.mjs. The plugin-supported native schema and nested permission fields have provider controls.

| Area | Added keys | Integration |
| --- | --- | --- |
| Appearance | chatFontFamily, codeFontFamily, wheelScrollSpeed | Original GUI API; custom family names and scroll multiplier. IDE font-follow flags remain IDE-specific. |
| History | chatWindowing, chatPageSize, chatLatestPages, chatHistoryPages | Replaces retired chatPagination; original bounds, conditional page counts and memory budget. |
| Presentation | transcriptViewMode, runViewPlacement | Classic/Normal/Thinking/Verbose and run placement. Session choices and project pins still take precedence. |
| Session manager | sessionMcp.enabled, sessionMcp.areas | Sibling-preserving object writes; eleven tool areas, applied to new CLI processes. |
| Deferred paid | desktopSessionSync, sessionListDragDrop | Visible read-only; joining autoResumeOnLimit and allowAllCommandsByDefault. No entitlement bypass. |
| Read aloud | voice.readAloudLanguage, voice.readAloudVoice, voice.readAloudSpeed | Original language/style catalog and account defaults; language changes choose a compatible voice; blank speed resets to account. |

Native additions stay exclusively in Claude Code settings: modelSettings (per-model effort), ultracode and disableWorkflows. Per-model edits retain other models, caps and future fields; Auto removes only that model's effort. Global/project scope, inheritance and reset use the existing provider APIs. References checked on the audit date: [modelSettings](https://code.claude.com/docs/en/settings-reference#modelsettings), [ultracode](https://code.claude.com/docs/en/settings-reference#ultracode), [disableWorkflows](https://code.claude.com/docs/en/settings-reference#disableworkflows). Availability depends on runtime, model and policy.

Session-manager and voice sections expose installed versions, refresh and confirmed install/update/removal through original package APIs. Member session, local origin and CSRF checks apply; installation retains the original long timeout. No second installer was introduced.

Retired chatPagination is removed. Defaults match current source: fontSize16, nullable lineHeight, composer fields and notificationBanner. Null banner still appears enabled until the first permission decision; follow-up behavior uses the shared resolver. No GUI preferences enter the Desktop device database.

## Verification

| Check | Observed evidence | Limit |
| --- | --- | --- |
| Source audit | Zero missing GUI top-level/nested keys, stale controls, primitive default drift, native schema or permission omissions | Inventory does not prove visible controls or effects; new nested structures require review. |
| Test-first work | Loading/default/nested-write, package delegation and per-model preservation regressions failed before their implementations | Later inventory/UI/HTTP coverage was added afterward. |
| Actual runtime | Isolated OS-home, Desktop DB and native config; real backend v0.38.3, fixture member identity only | Not member-entitlement validation; no credentials copied. |
| GUI changes | Fourteen new writable fields updated through actual Desktop HTTP and original backend; bad ranges rejected, voice siblings preserved | Transport/validation/effective values, not every visual effect. |
| Original consumers | Backend values produce Georgia/Menlo CSS variables, wheel distance100 from50 at2x, six100-entry pages, latest3 and history reach2/1 | Executed original pure functions; browser layout, gestures and memory retention not observed. |
| Read aloud | Actual service generated Korean PCM: 80,000 bytes at0.8 versus54,666 at1.2 for the same short synthetic sentence and supported voice | Synthesis and speed effect verified; OS playback and UI speaker interaction not checked. |
| Native scope | Global edits, project false override and reset to inherited true; unrelated env/native voice retained | No ultracode/workflow model job executed. |
| Model effort | Original legacy resolver omits the launch override when per-model effort exists; edits/reset preserve other models and caps | Not fresh model-response or provider UI evidence. |
| Packages | Real installed/latest results: session-manager0.5.6 and extend-kit0.11.0 | Install/remove delegation is adapter-tested; global packages were not installed or removed. |
| Screen checks | Blocked: computer/browser tool connection unavailable | No screenshot/video capture started. Browser/Electron visual verification remains open. |

Prior Terminal AppleEvent timeout, OS notification positive case and other historical partial results are not relabeled as fixed. Paid entitlement integration remains deferred.

## Repeatable workflow

The versioned skill is .agents/skills/swttch-desktop-settings-parity/SKILL.md, also registered in the user's Codex skill directory. Invoke $swttch-desktop-settings-parity.

From Desktop:

~~~bash
bash ./scripts/build.sh settings-audit
bash ./scripts/build.sh test
bash ./scripts/build.sh build
~~~

The skill covers source inventory, ownership/scopes, sibling preservation, test-first behavior fixes, isolated verification, explicit effect-status reporting and cleanup. Clean inventory and saved settings are not an end-to-end pass.

## Final checks and handoff

All 213 Desktop tests passed with no skips or failures. The syntax/TypeScript/production build passed. Package confirmation/cancel and subsequent refresh were also exercised in a DOM test; this is not an OS package installation. The skill validator passed.

The temporary host/backend were stopped after verification. The actual Desktop development app was started with the new code and the existing backend was reused. HTTP/process readiness is verified; visual rendering remains unverified because computer control is unavailable.
