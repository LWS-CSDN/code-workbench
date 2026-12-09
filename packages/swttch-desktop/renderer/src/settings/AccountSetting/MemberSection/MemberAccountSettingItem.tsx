import { t, useShellTranslation } from '../../../i18n';
import { useMemberAuth } from '../../../MemberAuth';

export function MemberAccountSettingItem() {
  useShellTranslation();
  const member = useMemberAuth();
  const account = member.data?.accounts.find(account => account.id === member.data?.activeAccountId);
  return <div className="space-y-5 py-5">
    {account && <><div><p className="font-medium">{account.name || account.email}</p><p className="mt-1 text-sm text-muted">{account.email}</p></div><div><p className="text-sm text-muted">{t('Desktop plan')}</p><p className="mt-1">{account.entitlement.plan === 'free' ? t('Free') : account.entitlement.plan}</p></div>
      {account.entitlement.benefits.map(benefit => <div key={benefit.firstLinkedAt} className="text-sm"><p>{t('Allround earlybird benefit')}</p><p className="mt-1 text-muted">{benefit.endsAt ? new Date(benefit.endsAt).toLocaleDateString() : t('Your license is linked. Desktop benefit details will follow.')}</p></div>)}
    </>}
    <button type="button" className="rounded-lg bg-selected px-4 py-2 text-sm" disabled={member.busy} onClick={member.addAccount}>{t('Add Swttch account')}</button>
    {member.error && <p role="alert" className="text-sm text-red-300">{member.error}</p>}
  </div>;
}
