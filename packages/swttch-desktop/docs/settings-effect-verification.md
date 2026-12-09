# Settings effect verification

Task 87. Paid member entitlements are excluded. A saved value is not a passing effect test. Synthetic transcripts exercise the real renderer; they do not establish real CLI behavior. The member profile is a fixture; settings, source parser, backend and UI are real. No plugin source changes.

| Preference | Current evidence / remaining work |
| --- | --- |
| chatPagination | Real 140-turn transcript: on renders 24 send sections and Load older; off renders all 140 with FIRST and LAST present. |
| hideToolCalls | Real CLI Read card disappears when enabled; actual assistant response remains visible. |
| includeNestedSessions | Real project detail includes parent and child when enabled, parent only when disabled. |
| generateSessionTitles | PASS (GUI request scope): actual generate_session_title request on for new session, absent off. CLI may independently create ai-title entries; label/description now state this distinction. |
| sessionTitleFromLastPrompt | PASS after fix: same real sidebar/tab LAST PROMPT vs SUMMARY FALLBACK. After host restart, stale FIRST PROMPT cache is refreshed to SUMMARY FALLBACK by the first settings read. |
| autoResumeOnLimit | EXCLUDED: separately deferred entitlement integration. |
| allowAllCommandsByDefault | EXCLUDED: separately deferred entitlement integration. |
| syncModelToDefault | False: changing session Haiku to Sonnet leaves native default haiku. True: same UI change updates default sonnet; fresh real CLI starts Sonnet. |
| contextBadgeDisplay | Real token badge 7k; none removes badge while keeping messages. Percentage baseline also observed. |
| composerSendShortcut | Enter submits; modEnter leaves plain Enter as newline and Meta+Enter submits a real CLI response. |
| composerSendShortcutCustom | Ctrl+Shift+Y submits real Read/response. |
| composerNewlineShortcut | Shift+Enter and Enter under modEnter insert draft newline. |
| composerNewlineShortcutCustom | Ctrl+Shift+U inserts real draft newline. |
| composerFollowUpBehavior | PASS: queue card waits for FIRST_QUEUE_DONE then real QUEUE_FOLLOWUP_OK; steer arrives during sleep and actual reply changes to STEER_FOLLOWUP_OK. |
| theme | Browser and Electron shell light/dark/system and restart. Existing real PTY buffer TERMINAL_EFFECT_OK stays mounted across terminal light/dark. |
| fontSize | Real chat computed font-size changes 18px to 19px; shell retains required 14px. Label clarified as chat font size. |
| zoomLevel | Real chat computed zoom 1.1 after Desktop API change. |
| lineHeight | Real chat --chat-line-height 2.2 after Desktop API change. |
| softWrap | Real chat soft-wrap class and wrapped code blocks after Desktop API change. |
| autoScrollThreshold | At bottom distance650px threshold1 leaves scroll paused/down button shown; threshold1000 re-arms follow, font growth lands within2px of bottom. |
| autoOpenDiffOnPermission | Real Edit opens overlay automatically when on; second Edit with off shows approval only until file clicked. Both actual file edits verified. |
| browserDiffPresentation | Overlay and new browser tab observed for real Edit requests; approved diffs change sample.txt contents. |
| notificationBanner | PARTIAL: off rejects SHOW_NOTIFICATION (allowed:false). Permission requests were exercised, but a real OS completion banner was not observed; no positive pass. |
| notificationSound | Original playback invokes real afplay; selected Glass path and exit 0 observed through forwarding-only test instrumentation. Off ACK played:false. |
| notificationSoundVolume | Real afplay Glass invocation -v1.000 vs -v2.000; both exit0. |
| voice.speechLanguage | PASS: actual microphone START_DICTATION language en vs ko; generated English PCM was also transcribed by the real service. |
| voice.shortcut | PASS after fix: custom Alt+Shift+D starts actual microphone and does not split/create another panel. Default Alt+D is also reserved for chat. |
| voice.silenceTimeout | PASS: actual microphone START/STOP interval3.53s with3s setting vs1.52s with1s setting; recorder returns idle. |
| cliPath | Configured temporary authentication-only exec shim records actual launch and forwards to installed real CLI; real Read, Edit, Bash and replies verified. |
| terminalApp | FAIL / environment blocker: selected Terminal launches, but AppleEvent delivery fails with -1712; user reports no Terminal window. CUA forbids Terminal access. Original BrowserBridge path remains unchanged. |
| openFilesWith | Real custom executable launched by original BrowserBridge (not mocked). |
| openFilesWithCustom.path | Real capture-editor executable received selected file path. |
| openFilesWithCustom.arguments | Real capture-editor received --effects and expanded %TARGET_PATH%. |
| debugMode | Fixed Desktop request diagnostics consumer. Real project request generates redacted debug/info JSONL with debug enabled; no bodies/headers/query data. |
| logLevel | Fixed minimum severity filter; actual successful project request no longer emits info at error level. Behavior regression tests cover off/debug/info/warn/error. |

## Native settings and management

Native settings stay in Claude Code scope. The authentication-only test launcher forwards to the installed real CLI; it does not emulate model replies or tools. User native configuration was not changed; plugin source is untouched. Verification writes used isolated settings.

| Native control | Effect evidence / limitation |
| --- | --- |
| model | PASS: native default Sonnet starts real claude-sonnet-5-5; changed Haiku starts claude-haiku-5-5. |
| effortLevel | PASS at invocation: actual CLI accepts --effort low and completes real turns. No claim about subjective response quality. |
| language | PASS: real Korean response, then alternate scoped config yields French response. |
| alwaysThinkingEnabled | MODEL LIMIT: current5.5 models still think with false, matching official always-thinking behavior. This is not a Desktop save failure. |
| showThinkingSummaries | PARTIAL: actual --thinking-display summarized present on, absent off; positive summary-body rendering was not observed. |
| fastMode | UNAVAILABLE: real CLI initialize response sdk_opt_in_required. Editable native preference plus runtime note; no charged fast-mode request sent. |
| respectGitignore | FAIL in Desktop built-in picker: a real ignored file is excluded with true and false, including after backend restart. Original listProjectFiles ignores the preference. Native setting stays editable with a limitation note; plugin source restriction prevents a shared-runtime fix. |
| fileCheckpointingEnabled | PASS: real Edit with on creates old-file backup; real Edit with off leaves no session backup. |
| fileSuggestion | PASS: actual command receives query JSON, writes invocation marker, and returns native-suggestion.txt in the real @ picker. |
| spinnerVerbs | PASS: EFFECTS_SPINNER during real CLI execution; alternate config returns normal spinner verbs. |
| voice.enabled | PASS: false hides mic; true shows mic and enables actual capture. |
| permissions.defaultMode | PASS: fresh CLI system/init acceptEdits and matching chat mode. Alternate config default yields Ask before edits. |
| permissions.disableAutoMode | Observed UI restriction: Auto absent from mode choices with disable. No unsafe Auto job was executed. |
| permissions.disableBypassPermissionsMode | Observed UI restriction: Bypass absent from mode choices with disable. No bypass job was executed. |
| permissions.allow | PASS: allowed sleep command runs without a permission prompt. |
| permissions.ask | PASS: Edit still requests single approval in acceptEdits mode. |
| permissions.deny | PASS: exact echo DENIED_SETTINGS_PROBE denied, no alternative executed. |
| permissions.additionalDirectories | PASS: real Read of extra temporary-directory file succeeds without read approval. |
| env add | PASS: actual Add Environment Variable form creates ADDED_EFFECT; fresh real Bash prints ADDED_VIA_SETTINGS. |
| env edit/remove | PASS: actual form edit produces CHANGED_VIA_SETTINGS; deleting ADDED_EFFECT then starting a fresh real CLI yields EXISTING=CHANGED_VIA_SETTINGS NEW=ABSENT and SETTINGS_ENV_REMOVED_OK. Sibling value retained. |
| CLAUDE_CONFIG_DIR | PASS: project alternate directory changes real CLI config path, French response, voice visibility, default mode and spinner. Reset returns to original directory. |
| CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC | PARTIAL: actual CLI Bash prints TRAFFIC=1 and update control is policy-locked. Full outbound-traffic suppression was not packet-captured. |
| DISABLE_AUTOUPDATER | PARTIAL: actual CLI Bash prints UPDATER=1; policy lock is visible. An actual upgrade was not run against the user's CLI installation. |
| autoUpdatesChannel | NOT EXERCISED: real distribution/update path not run; disabled while updater is blocked by nonessential-traffic policy. |
| enableArtifact | PASS for availability: enabled alternate native config exposes claude-artifacts tools through real ToolSearch; project false yields no matching tools. No artifact published. |

## Existing shell and management actions

| Item | Actual evidence / limitation |
| --- | --- |
| Interface language and direction | PASS: root and real chat ko/rtl, then ltr restored. |
| Clock display, hour cycle, seconds, timezone, date format, weekday | PASS: actual timer time-only UTC24h with seconds; New York12h short date with weekday; weekday off removes it; original settings restored. |
| Existing session import preparation | PASS on synthetic source through real runtime: sdk-cli becomes swttch-standalone, user message unchanged; report updated1/failed0. |
| Privacy usage consent | Denied through original handler; fresh real chat no longer shows first-use consent banner. No claim of zero network events: original consent-decision events have a documented separate gate. |
| Announcements | Confirm/cancel and confirmed off exercised in original UI; off returns no announcements, original on restored. No active announcement delivery case was available. |
| Browser notification permission | Original request button exercised; actual OS banner remains unverified. |
| Accounts and pools | Real management page loads; isolated registry is empty. Account add/switch/pool operation not tested with copied credentials or simulated accounts. |
| Tunnel | PASS after Desktop host adapter fix: real cloudflared targets actual backend19837, public /version200, unauthenticated /internal/status401, paired external UI opens project and real REMOTE_SETTINGS_OK reply. Pairing QR/URL generated; public tunnel stopped after verification. |
| Sleep prevention | PASS: actual caffeinate -s -i -w backendPID created by UI; toggled off and process gone. |
| cloudflared installation | Not exercised: already installed. Original installation API/events are delegated and covered by adapter tests. |


## Fixes and test provenance

- Desktop title fallbacks ignored last-prompt preference and generated titles. A failing regression preceded the fix; source columns and original metadata remain preserved and the original parser supplies the fallback title. Existing explicit CLI rename precedence is retained.
- The embedded terminal palette was fixed dark. A failing behavior test preceded palette binding; the existing PTY and buffer are retained across theme changes.
- Desktop diagnostics now consumes debugMode/logLevel; failing redaction/severity tests preceded implementation. Original CLI log ownership is unchanged.
- Browser shortcut capture previously split a panel instead of starting dictation. A failing event-delivery regression preceded reserving original chat bindings in both host and frame listeners; real mic shortcut now works.
- Production relative assets broke settings/project deep links. A failing build-output URL resolution regression preceded the origin-based asset fix; direct settings reload now loads the real controls.
- The embedded tunnel page exposed the shell port and external requests failed403. Desktop now delegates original tunnel/OS APIs from host controls with the actual chat port. Failing adapter/HTTP regressions preceded the fix; no public-host allowance or plugin-source patch was introduced.
- Fast mode is refused by the current SDK runtime (sdk_opt_in_required). Native preference stays editable and now has an explicit runtime availability note; this is not a successful fast-mode execution.

## Final runtime and validation status

The 35 GUI fields include two excluded paid preferences. Of the remaining 33, 31 have observed effects, notificationBanner has only negative-gate evidence, and terminalApp failed with AppleEvent timeout -1712. Native and management limitations above remain open; this audit is not an all-settings pass.

All 206 Desktop tests passed, with zero skips or failures, and the TypeScript/production build passed. Test-first regressions cover the six functional fixes above; later inventory and availability-note tests are not represented as preexisting runtime proof.

The actual development Desktop was normally stopped and relaunched with the current code and backend v0.36.0. Its existing real chat transcript, cards, composer and WebSocket connection were restored. Calling the existing-server restart endpoint returned ready while preserving the existing backend listener PID; it did not spawn a competing server. No new prompt was sent in the user's real project.

Temporary microphone recordings ended. The public test tunnel and sleep guard were disabled, their processes exited, and the isolated host/backend were stopped. The actual user Desktop remains running. Screen capture tool use was ended after the required UI checks.
