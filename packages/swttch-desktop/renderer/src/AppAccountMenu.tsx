import { useRef } from 'react';
import { useSettingsCopy } from './i18n';
import { PATH } from './routes';
import { Dropdown } from './Dropdown';
import { SettingsIcon } from './SettingsIcon';
import { shortcutLabel } from '../../src/desktop-shortcuts.mjs';
import { macShortcuts, browserShortcuts } from './shortcut-platform';
import { useMemberAuth } from './MemberAuth';
import { t } from './i18n';

export function AppAccountMenu({ onSettings, onShortcuts }: { onSettings: (path?: string) => void; onShortcuts: () => void }) { const copy = useSettingsCopy();
  const member = useMemberAuth();
  const current = member.data?.accounts.find(account => account.id === member.data?.activeAccountId);
  const close = useRef<(() => void) | null>(null);
  const closeHelp = useRef<(() => void) | null>(null);
  const action = (callback: () => void) => { closeHelp.current?.(); close.current?.(); callback(); };
  const help = <section aria-label={copy.help} className="account-menu-panel account-help-panel">
    <button type="button" disabled className="account-menu-row"><SettingsIcon kind="gift" /><span>{copy.whatsNew}</span></button>
    <div className="account-menu-divider" />
    <button type="button" disabled className="account-menu-row"><SettingsIcon kind="computer" /><span>{copy.mobileSettings}</span></button>
    <button type="button" disabled className="account-menu-row"><SettingsIcon kind="browser" /><span>{copy.chromeSettings}</span></button>
    <button type="button" className="account-menu-row" onClick={() => action(onShortcuts)}><SettingsIcon kind="keyboard" /><span>{copy.shortcuts}</span></button>
    <button type="button" disabled className="account-menu-row"><SettingsIcon kind="info" /><span>{copy.userGuide}</span></button>
    <button type="button" disabled className="account-menu-row"><SettingsIcon kind="shield" /><span>{copy.privacyCenter}</span><SettingsIcon kind="external" className="ms-auto text-muted" /></button>
  </section>;
  return <Dropdown placement="right-end" closeRef={close} onClose={() => closeHelp.current?.()} content={<section aria-label={copy.accountMenu} className="account-menu-panel">
    <button type="button" className="account-profile" onClick={() => action(() => onSettings(PATH.ACCOUNT_SETTINGS))}><span className="account-avatar">{(current?.name || current?.email || 'S').slice(0, 1).toUpperCase()}</span><span className="min-w-0 text-start"><strong className="block truncate font-medium">{current?.name || copy.appAccount}</strong><span className="block truncate text-muted">{current?.email || copy.notSignedIn}</span><span className="block text-xs text-muted">{current?.entitlement.plan === 'free' ? t('Free') : current?.entitlement.plan}</span></span></button>
    {member.data?.accounts.map(account => <button type="button" key={account.id} className="account-menu-row" disabled={member.busy} aria-pressed={account.id === current?.id} onClick={() => action(() => member.select(account.id))}><span className="min-w-0 flex-1 truncate">{account.email}</span>{account.id === current?.id && <span className="text-xs text-muted">{t('Current account')}</span>}</button>)}
    <button type="button" className="account-menu-row" disabled={member.busy} onClick={() => action(member.addAccount)}><SettingsIcon kind="invite" /><span>{t('Add Swttch account')}</span></button>
    {member.error && <p role="alert" className="px-3 py-2 text-sm text-red-300">{member.error}</p>}
    <div className="account-menu-divider" />
    <button type="button" className="account-menu-row" onClick={() => action(() => onSettings(PATH.SETTINGS_PLAN))}><SettingsIcon kind="gauge" /><span>{copy.planManagement}</span></button>
    <button type="button" disabled className="account-menu-row"><SettingsIcon kind="pet" /><span>{copy.showPet}</span></button>
    <button type="button" disabled className="account-menu-row"><SettingsIcon kind="invite" /><span>{copy.inviteFriends}</span></button>
    <button type="button" className="account-menu-row" onClick={() => action(() => onSettings(PATH.SETTINGS_GENERAL))}><SettingsIcon /><span>{copy.settings}</span><kbd className="shortcut-keys ms-auto">{shortcutLabel('settings', macShortcuts, browserShortcuts)}</kbd></button>
    <div className="account-menu-divider" />
    <div className="account-submenu"><Dropdown closeRef={closeHelp} submenu placement="right-end" content={help}><button type="button" className="account-menu-row"><SettingsIcon kind="plugin" /><span>{copy.help}</span><SettingsIcon kind="chevron" className="ms-auto text-muted" /></button></Dropdown></div>
    <button type="button" disabled={member.busy || !current} className="account-menu-row" onClick={() => current && action(() => member.logout(current.id))}><SettingsIcon kind="logout" /><span>{copy.logout}</span></button>
  </section>}><button type="button" className="account-rail-button" aria-label={copy.appAccount} aria-expanded="false"><span className="account-avatar">{(current?.name || current?.email || 'S').slice(0, 1).toUpperCase()}</span></button></Dropdown>;
}
