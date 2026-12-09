# Desktop settings parity

Audited against the current plugin settings UI and `backend/src/core/features/settings.ts` on 2026-11-08. Plugin, shared backend and shared webview sources remain unchanged.

Appearance and Notifications have independent Desktop menu entries. Chat preferences use the original global `GET_SETTINGS` / `SAVE_SETTINGS` protocol with no second SQLite copy. Existing project overrides retain their original runtime precedence. Desktop-owned interface language and direction retain their per-field import-once migration and explicit propagation.

| Plugin preference | Desktop destination or disposition |
| --- | --- |
| `cliPath` | Chat settings / runtime |
| `nodePath` | IDE bootstrap selects its Node executable; Desktop launches its own Node host |
| `theme` | Appearance |
| `fontSize` | Appearance |
| `zoomLevel` | Appearance |
| `lineHeight` | Appearance |
| `autoScrollThreshold` | Appearance |
| `softWrap` | Appearance |
| `debugMode` | Chat settings / advanced |
| `logLevel` | Chat settings / advanced |
| `terminalApp` | Chat settings / runtime |
| `openFilesWith` | Chat settings / runtime |
| `openFilesWithCustom` | Chat settings / runtime |
| `hostMode` | JetBrains editor-tab/tool-window placement has no Desktop counterpart |
| `openSettingsAs` | Desktop owns settings navigation; the embedded chat header is hidden |
| `chatPagination` | Chat settings / conversation |
| `hideToolCalls` | Chat settings / conversation |
| `includeNestedSessions` | Chat settings / conversation |
| `uiDirection` | Desktop General: import-once direction and explicit propagation |
| `uiLanguage` | Desktop General: import-once interface language and explicit propagation |
| `voice` | Chat settings / voice |
| `useCtrlEnterToSend` | Legacy value read by the shared composer shortcut resolver |
| `composerSendShortcut` | Chat settings / composer |
| `composerSendShortcutCustom` | Chat settings / composer |
| `composerNewlineShortcut` | Chat settings / composer |
| `composerNewlineShortcutCustom` | Chat settings / composer |
| `composerFollowUpBehavior` | Chat settings / composer |
| `contextBadgeDisplay` | Chat settings / composer |
| `notificationBanner` | Notifications |
| `notificationSound` | Notifications |
| `notificationSoundVolume` | Notifications |
| `focusInputOnEditorContext` | JetBrains editor-context integration |
| `autoResumeOnLimit` | Chat settings / conversation |
| `allowAllCommandsByDefault` | Chat settings / conversation |
| `attachEditorContext` | JetBrains editor-context integration |
| `autoOpenDiffOnPermission` | Chat settings / diff |
| `diffSurface` | Without an IDE bridge the existing backend resolves to its built-in viewer |
| `browserDiffPresentation` | Chat settings / diff |
| `syncModelToDefault` | Chat settings / conversation |
| `generateSessionTitles` | Chat settings / conversation |
| `sessionTitleFromLastPrompt` | Chat settings / conversation |
| `dockLayout` | Desktop replaces the original chat header with its own tab strip |
| `env` | CLAUDE_CONFIG_DIR already uses the existing scoped Claude Code bootstrap API |
| `language` | Legacy migration-only key; native language is in Claude Code model settings |
| `respectGitignoreForContext` | Legacy migration-only key; native respectGitignore is already in Claude Code settings |
| `ultracode` | Legacy migration-only key; provider-native configuration remains provider owned |
| `showDiffInIde` | Legacy migration-only key; the backend resolves the viewer from current host capabilities |

## Claude Code native settings

Native keys are edited only in Claude Code settings, using the existing scope/project selector, `GET_CLAUDE_SETTINGS` / `SAVE_CLAUDE_SETTINGS`, inheritance/reset badges and official JSON key references. They never enter the GUI settings API or Desktop preference database. Existing controls cover model, effort, response language, thinking, fast mode, thinking summaries, gitignore, checkpointing, file suggestions, spinner verbs, voice enablement, permission policies/rules, environment variables, config directory, nonessential traffic, auto-update policy and update channel. The missing `enableArtifact` control is now in Claude Code → Tools, with the documented false-wins behavior described in the row and a link to https://code.claude.com/docs/en/artifacts#disable-artifacts. Voice preferences link to the CLI-owned enablement control rather than duplicating it.

## Management surfaces and actions

Privacy consent/announcements, browser/OS permissions and Claude account/pool management retain their existing specialized applications through allowlisted paired views. Remote tunnel controls now live in Desktop and delegate to the original tunnel, pairing, installation and sleep-guard APIs with the actual backend port. Membership billing remains outside this task.

The new session-import preparation action delegates to `UPDATE_SESSIONS_ENTRYPOINT` after the user selects a registered project; it never runs automatically or rewrites transcripts in Desktop. Sound and application lists come from their existing backend catalogs. Sound preview delegates to `PLAY_SYSTEM_SOUND`. Backend validation, scoped persistence, change broadcasts and CLI/session logic remain in the original runtime.

## Drift prevention and verification

`chat-settings-catalog.mjs` lists exposed GUI fields; `chat-settings-coverage.mjs` records every other current key. A regression compares these with the original defaults and fails on an unaccounted new key. The build extracts only needed strings from all twelve original plugin translations and adds translated Desktop-specific field descriptions. The shared composer shortcut resolver is bundled from its original source for collision checks, legacy fallbacks and key recording.

API regression coverage includes member authentication, CSRF, key separation, original payload preservation, nested sibling preservation, serialized updates, rejected writes, detected catalogs, sound previews, custom-editor defaults, and explicitly selected project actions. UI tests also exercise drafts, errors, shortcut recording and saving detected editor names. API and behavioral regressions were run failing before their respective implementations; control interaction and full-key inventory checks were added after the first UI implementation.

The 35 GUI controls include two read-only paid preferences (autoResumeOnLimit, allowAllCommandsByDefault). Existing values remain visible; both the UI and Desktop write API reject changes until the separately deferred member entitlement integration is ready. They do not fall back to plugin license mutation.

### Verified locally (2026-11-08)

All 195 Desktop tests and the TypeScript/production build passed. In the browser, a temporary Desktop profile and OS-home wrapper used the real local backend: font size/wrapping, context badge, custom editor executable/arguments, and voice language/timeout/shortcut persisted across navigation; a conflicting send/newline shortcut was rejected without overwriting the existing value. System sound names were checked against the real catalog. Native Artifacts was saved globally and its project override reset to inheritance while unrelated project voice/env values were retained. The four management routes retain their original paired applications; Privacy loaded successfully without changing consent. The normal Electron app was quit and relaunched, restored its existing chats, and loaded both independent settings pages with the existing user values. No prompt was sent.

The initial fixture had only isolated environment directories, which did not isolate the original GUI settings path based on os.homedir(). This was detected on the initial language selection, before other setting edits; that selection matched the existing Korean/LTR values. All subsequent writes used a test-only OS-home wrapper. User GUI and native file hashes were unchanged across that isolated verification. The wrapper and fixtures are temporary test files, not shipped source or plugin changes.

### Theme rendering regression (2026-11-08)

The initial settings audit verified theme persistence but missed the shell rendering boundary: the shell stylesheet forced dark colors. The shell now consumes the shared chat-settings query on every app route and applies light/dark/system to its root color scheme and semantic palette. Settings cards, inputs, dropdowns and account menus use that same palette. One app-level observer owns polling for external changes; settings pages share its cache. The original embedded chat keeps its own existing theme subscription. No separate theme preference or plugin source change was introduced.

A test-first regression covers saved light/dark preferences, OS light/dark changes in system mode, explicit-mode precedence, missing-preference fallback and listener cleanup. Browser verification additionally covers the real control→API→persisted preference→root styles, chat rendering and system media emulation (cleared afterward). Electron was normally quit/relaunched with the saved light preference and existing chats restored. This closes the rendering gap; the prior 195-test result alone did not prove that behavior.

### Actual effects audit (2026-11-08)

The earlier 195-test verification above established persistence and navigation, not every runtime effect. The follow-up [settings effect verification](settings-effect-verification.md) records every GUI/native field, actual CLI and renderer evidence, six Desktop fixes, 206 passing tests, actual Desktop restart, and explicit remaining failures and unverified cases.

### Source refresh (2026-11-26)

The [dated refresh](settings-parity-2026-11-26.md) supersedes the older inventory: 62 top-level GUI keys, 50 Desktop GUI controls (four paid preferences deferred), current native keys, retired pagination and new history/font/reading/session controls. Historical counts above retain their original dates. This refresh has no actual screen verification because the computer connection is unavailable.

### Tauri migration source refresh (2026-11-28)

The current plugin replaces record-count `chatPageSize` with message-count `chatMessagesPerPage` (default 20, range 10–1000). Desktop now edits the new key and computes its loading budget from message counts. The legacy key remains untouched for older plugin installations; `chatPageSizeMigrated` belongs exclusively to the original runtime migration. No plugin source was changed. A new shared contract first failed on the unknown current key, then passed against Node and Rust after the catalog/control update. The old reference test default expectation was explicitly updated for this upstream specification change; all other reference scenarios remain.

This refresh verifies the new key transport and source inventory separately from actual history-window effects. It does not renew all earlier settings audit results; see [the Tauri validation record](tauri-validation.md) for runtime observations and limitations.

Final macOS UI check: the native control displayed 10–1000, saving 30 updated the loading budget from 200 to 300, and Chrome on the same Rust service read 30. The real installed editor catalog also rendered after the raw catalog transport regression was fixed. Both OS-home and Desktop data were isolated for these writes. Actual long-history retention/request effects were not re-measured; they remain separate from the observed setting and budget effects.
