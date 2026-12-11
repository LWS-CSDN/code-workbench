import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { desktopApi } from '../../../api';
import { SettingsRow } from '../../../SettingsControls';
import { updatePayload } from './target.mjs';

const key = ['claude-code-cli-update'];

export function CliVersionSettingItem() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: key, queryFn: desktopApi.cliUpdateInfo });
  const busy = useIsMutating({ mutationKey: key }) > 0;
  const mutation = useMutation({
    mutationKey: key,
    mutationFn: desktopApi.updateCli,
    retry: false,
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  const info = query.data;
  const payload = updatePayload(info);
  const error = mutation.error ?? query.error;
  const unavailable = info?.updateMode === 'none' ? '请通过原安装方式更新'
    : !info?.cliVersion ? '未检测到 CLI 版本'
    : !info.latest ? '未获取到可用版本' : '已是最新版本';
  return <SettingsRow title="Claude Code" description={error?.message}>
    <div className="flex flex-wrap items-center justify-end gap-2" aria-live="polite">
      <span className="text-muted">{info?.cliVersion ?? (query.isPending ? '正在检测…' : '版本未知')}</span>
      {busy || payload ? <button type="button" className="settings-select" disabled={busy || query.isFetching}
        onClick={() => { if (payload && !client.isMutating({ mutationKey: key })) mutation.mutate(payload); }}>
        {busy ? '正在更新…' : payload?.version ? `更新到 ${payload.version}` : '更新到渠道最新版'}
      </button> : info && <span className="text-muted">{unavailable}</span>}
      {!busy && (query.isError || (info && !info.latest && info.updateMode !== 'none')) &&
        <button type="button" className="settings-select" disabled={query.isFetching} onClick={() => void query.refetch()}>重新检测</button>}
    </div>
  </SettingsRow>;
}
