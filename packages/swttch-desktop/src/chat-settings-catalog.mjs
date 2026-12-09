export const chatSettingsCatalog = Object.freeze([
  {
    "key": "inlineVisuals",
    "section": "conversation",
    "copy": "appearance.inlineVisuals",
    "kind": "switch",
    "default": true
  },
  {
    "key": "rotateModelShortcut",
    "section": "composer",
    "copy": "cli.model.rotateModel",
    "kind": "select",
    "default": null,
    "options": [
      [
        "default",
        "audit.default"
      ],
      [
        "custom",
        "general.composer.custom"
      ],
      [
        "off",
        "cli.model.rotateModel.off"
      ]
    ]
  },
  {
    "key": "rotateModelShortcutCustom",
    "section": "composer",
    "copy": "cli.model.rotateModel",
    "kind": "shortcut",
    "default": null
  },
  {
    "key": "hideToolCalls",
    "section": "conversation",
    "copy": "appearance.hideToolCalls",
    "kind": "switch",
    "default": false
  },
  {
    "key": "includeNestedSessions",
    "section": "conversation",
    "copy": "audit.includeNested",
    "kind": "switch",
    "default": false
  },
  {
    "key": "generateSessionTitles",
    "section": "conversation",
    "copy": "general.generateSessionTitles",
    "kind": "switch",
    "default": true
  },
  {
    "key": "sessionTitleFromLastPrompt",
    "section": "conversation",
    "copy": "general.sessionTitleFromLastPrompt",
    "kind": "switch",
    "default": true
  },
  {
    "key": "autoResumeOnLimit",
    "deferredPaid": true,
    "section": "conversation",
    "copy": "general.autoResumeOnLimit",
    "kind": "switch",
    "default": false
  },
  {
    "key": "allowAllCommandsByDefault",
    "deferredPaid": true,
    "section": "conversation",
    "copy": "permissions.allowAllCommands",
    "kind": "switch",
    "default": false
  },
  {
    "key": "syncModelToDefault",
    "section": "conversation",
    "copy": "cli.model.syncToDefault",
    "kind": "switch",
    "default": true
  },
  {
    "key": "contextBadgeDisplay",
    "section": "composer",
    "copy": "general.composer.contextBadge",
    "kind": "select",
    "default": "percent",
    "options": [
      [
        "percent",
        "general.composer.contextBadge.percent"
      ],
      [
        "tokens",
        "general.composer.contextBadge.tokens"
      ],
      [
        "none",
        "general.composer.contextBadge.none"
      ]
    ]
  },
  {
    "key": "composerSendShortcut",
    "section": "composer",
    "copy": "general.composer.send",
    "kind": "select",
    "default": null,
    "options": [
      [
        "enter",
        "general.composer.send.enter"
      ],
      [
        "modEnter",
        "general.composer.send.modEnter"
      ],
      [
        "custom",
        "general.composer.custom"
      ]
    ]
  },
  {
    "key": "composerSendShortcutCustom",
    "section": "composer",
    "copy": "general.composer.send",
    "kind": "shortcut",
    "default": null
  },
  {
    "key": "composerNewlineShortcut",
    "section": "composer",
    "copy": "general.composer.newline",
    "kind": "select",
    "default": null,
    "options": [
      [
        "shiftEnter",
        "general.composer.newline.shiftEnter"
      ],
      [
        "enter",
        "general.composer.newline.enter"
      ],
      [
        "custom",
        "general.composer.custom"
      ]
    ]
  },
  {
    "key": "composerNewlineShortcutCustom",
    "section": "composer",
    "copy": "general.composer.newline",
    "kind": "shortcut",
    "default": null
  },
  {
    "key": "composerFollowUpBehavior",
    "section": "composer",
    "copy": "general.composer.followUp",
    "kind": "select",
    "default": null,
    "options": [
      [
        "steer",
        "general.composer.followUp.steer"
      ],
      [
        "queue",
        "general.composer.followUp.queue"
      ]
    ]
  },
  {
    "key": "theme",
    "section": "appearance",
    "copy": "appearance.theme.colorTheme",
    "kind": "select",
    "default": "system",
    "options": [
      [
        "system",
        "appearance.theme.colorTheme.systemOs"
      ],
      [
        "light",
        "appearance.theme.colorTheme.light"
      ],
      [
        "dark",
        "appearance.theme.colorTheme.dark"
      ]
    ]
  },
  {
    "key": "fontSize",
    "section": "appearance",
    "copy": "appearance.theme.fontSize",
    "kind": "number",
    "default": 16,
    "min": 8,
    "max": 32,
    "step": 1
  },
  {
    "key": "zoomLevel",
    "section": "appearance",
    "copy": "audit.zoom",
    "kind": "number",
    "default": 1,
    "min": 0.5,
    "max": 3,
    "step": 0.1
  },
  {
    "key": "lineHeight",
    "section": "appearance",
    "copy": "appearance.theme.lineSpacing",
    "kind": "number",
    "default": null,
    "min": 0.5,
    "max": 10,
    "step": 0.1,
    "nullable": true
  },
  {
    "key": "softWrap",
    "section": "appearance",
    "copy": "appearance.softWrap",
    "kind": "switch",
    "default": false
  },
  {
    "key": "autoScrollThreshold",
    "section": "appearance",
    "copy": "appearance.scrolling.autoScrollThreshold",
    "kind": "number",
    "default": 80,
    "min": 1,
    "step": 1
  },
  {
    "key": "autoOpenDiffOnPermission",
    "section": "diff",
    "copy": "diffView.autoOpen",
    "kind": "switch",
    "default": true
  },
  {
    "key": "browserDiffPresentation",
    "section": "diff",
    "copy": "diffView.presentation",
    "kind": "select",
    "default": "new-tab",
    "options": [
      [
        "new-tab",
        "diffView.presentation.newTab"
      ],
      [
        "overlay",
        "diffView.presentation.overlay"
      ]
    ]
  },
  {
    "key": "notificationBanner",
    "section": "notifications",
    "copy": "general.notifications.banner",
    "kind": "switch",
    "default": null
  },
  {
    "key": "notificationSound",
    "section": "notifications",
    "copy": "general.notifications.sound",
    "kind": "sound",
    "default": null
  },
  {
    "key": "notificationSoundVolume",
    "section": "notifications",
    "copy": "general.notifications.volume",
    "kind": "number",
    "default": 5,
    "min": 1,
    "max": 10,
    "step": 1
  },
  {
    "key": "voice.speechLanguage",
    "section": "voice",
    "copy": "general.voice.speechLanguage",
    "kind": "text",
    "default": ""
  },
  {
    "key": "voice.shortcut",
    "section": "voice",
    "copy": "general.voice.shortcut",
    "kind": "shortcut",
    "default": "Alt+D"
  },
  {
    "key": "voice.silenceTimeout",
    "section": "voice",
    "copy": "general.voice.silenceTimeout",
    "kind": "number",
    "default": 15,
    "min": 1,
    "max": 15,
    "step": 1
  },
  {
    "key": "cliPath",
    "section": "runtime",
    "copy": "cli.path",
    "kind": "text",
    "default": null
  },
  {
    "key": "terminalApp",
    "section": "runtime",
    "copy": "cli.terminal.app",
    "kind": "terminal",
    "default": null
  },
  {
    "key": "openFilesWith",
    "section": "runtime",
    "copy": "cli.openFilesWith",
    "kind": "editor",
    "default": null
  },
  {
    "key": "openFilesWithCustom.path",
    "section": "runtime",
    "copy": "audit.editorPath",
    "kind": "text",
    "default": ""
  },
  {
    "key": "openFilesWithCustom.arguments",
    "section": "runtime",
    "copy": "audit.editorArguments",
    "kind": "text",
    "default": "%TARGET_PATH%"
  },
  {
    "key": "debugMode",
    "section": "advanced",
    "copy": "advanced.debugging.debugMode",
    "kind": "switch",
    "default": false
  },
  {
    "key": "logLevel",
    "section": "advanced",
    "copy": "advanced.debugging.logLevel",
    "kind": "select",
    "default": "info",
    "options": [
      [
        "debug",
        "advanced.debugging.logLevel.debug"
      ],
      [
        "info",
        "advanced.debugging.logLevel.info"
      ],
      [
        "warn",
        "advanced.debugging.logLevel.warning"
      ],
      [
        "error",
        "advanced.debugging.logLevel.error"
      ]
    ]
  },
  {
    "key": "chatFontFamily",
    "section": "appearance",
    "copy": "appearance.theme.chatFont",
    "kind": "text",
    "default": null
  },
  {
    "key": "codeFontFamily",
    "section": "appearance",
    "copy": "appearance.theme.codeFont",
    "kind": "text",
    "default": null
  },
  {
    "key": "wheelScrollSpeed",
    "section": "appearance",
    "copy": "appearance.scrolling.wheelScrollSpeed",
    "kind": "number",
    "default": 1,
    "min": 0.5,
    "max": 5,
    "step": 0.25
  },
  {
    "key": "chatMessagesPerPage",
    "section": "loading",
    "copy": "general.chatLoading.pageSize",
    "kind": "number",
    "default": 20,
    "min": 10,
    "max": 1000,
    "step": 1
  },
  {
    "key": "chatLatestPages",
    "section": "loading",
    "copy": "general.chatLoading.latestPages",
    "kind": "number",
    "default": 5,
    "min": 2,
    "max": 20,
    "step": 1
  },
  {
    "key": "chatHistoryPages",
    "section": "loading",
    "copy": "general.chatLoading.historyPages",
    "kind": "number",
    "default": 5,
    "min": 2,
    "max": 20,
    "step": 1
  },
  {
    "key": "chatWindowing",
    "section": "loading",
    "copy": "general.chatLoading.windowing",
    "kind": "switch",
    "default": true
  },
  {
    "key": "transcriptViewMode",
    "section": "conversation",
    "copy": "appearance.transcriptViewMode",
    "kind": "select",
    "default": "normal",
    "options": [
      [
        "classic",
        "appearance.transcriptViewMode.classic"
      ],
      [
        "normal",
        "appearance.transcriptViewMode.normal"
      ],
      [
        "thinking",
        "appearance.transcriptViewMode.thinking"
      ],
      [
        "verbose",
        "appearance.transcriptViewMode.verbose"
      ]
    ]
  },
  {
    "key": "runViewPlacement",
    "section": "conversation",
    "copy": "audit.runViewPlacement",
    "kind": "select",
    "default": null,
    "options": [
      [
        "",
        "audit.default"
      ],
      [
        "side",
        "audit.runViewPlacement.side"
      ],
      [
        "center",
        "audit.runViewPlacement.center"
      ],
      [
        "page",
        "audit.runViewPlacement.page"
      ],
      [
        "tab",
        "audit.runViewPlacement.tab"
      ]
    ]
  },
  {
    "key": "desktopSessionSync",
    "section": "sessions",
    "copy": "general.sessionManager.desktopSync",
    "kind": "switch",
    "default": false,
    "deferredPaid": true
  },
  {
    "key": "sessionListDragDrop",
    "section": "sessions",
    "copy": "general.sessionManager.dragDrop",
    "kind": "switch",
    "default": false,
    "deferredPaid": true
  },
  {
    "key": "sessionMcp.enabled",
    "section": "sessions",
    "copy": "audit.sessionMcpEnabled",
    "kind": "switch",
    "default": true
  },
  {
    "key": "sessionMcp.areas",
    "section": "sessions",
    "copy": "audit.sessionMcpAreas",
    "kind": "checklist",
    "default": [
      "session_mgmt",
      "session"
    ],
    "options": [
      [
        "session_mgmt",
        "audit.mcpArea.session_mgmt"
      ],
      [
        "session",
        "audit.mcpArea.session"
      ],
      [
        "sidebar",
        "audit.mcpArea.sidebar"
      ],
      [
        "window",
        "audit.mcpArea.window"
      ],
      [
        "view",
        "audit.mcpArea.view"
      ],
      [
        "host",
        "audit.mcpArea.host"
      ],
      [
        "pr",
        "audit.mcpArea.pr"
      ],
      [
        "settings",
        "audit.mcpArea.settings"
      ],
      [
        "directory",
        "audit.mcpArea.directory"
      ],
      [
        "connectors",
        "audit.mcpArea.connectors"
      ],
      [
        "turn",
        "audit.mcpArea.turn"
      ]
    ]
  },
  {
    "key": "voice.readAloudLanguage",
    "section": "readAloud",
    "copy": "general.readAloud.language",
    "kind": "read-language",
    "default": null
  },
  {
    "key": "voice.readAloudVoice",
    "section": "readAloud",
    "copy": "general.readAloud.voice",
    "kind": "read-voice",
    "default": null
  },
  {
    "key": "voice.readAloudSpeed",
    "section": "readAloud",
    "copy": "general.readAloud.speed",
    "kind": "number",
    "default": null,
    "min": 0.7,
    "max": 1.5,
    "step": 0.1,
    "nullable": true
  }
]);
