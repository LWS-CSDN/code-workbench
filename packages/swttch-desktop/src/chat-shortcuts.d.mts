export function conflictingBinding(settings: {[key:string]:import('./provider-settings.mjs').SettingValue}):string|null;
export function resolveComposerShortcuts(settings:{[key:string]:import('./provider-settings.mjs').SettingValue}):{send:string;newline:string};
export function formatShortcut(parts:{ctrl:boolean;alt:boolean;shift:boolean;meta:boolean;key:string}):string;
export function parseShortcut(value:string):{ctrl:boolean;alt:boolean;shift:boolean;meta:boolean;key:string}|null;

export function matchesShortcut(event: Pick<KeyboardEvent,'key'|'code'|'ctrlKey'|'altKey'|'metaKey'|'shiftKey'>, shortcut:string|null|undefined):boolean;

export function resolveFollowUpBehavior(settings:Record<string,import('./provider-settings.mjs').SettingValue>):'steer'|'queue';
