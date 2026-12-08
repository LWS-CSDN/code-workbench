const repository = 'LWS-CSDN/code-workbench';
const releaseBase = `https://github.com/${repository}/releases`;
const stableVersion = /^v?((?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8}))$/;

type Update = { status: 'current' } | { status: 'available' | 'release-page'; version: string; notes: string; url: string };

export function describeRelease(installed: string, data: unknown): Update {
  if (!data || typeof data !== 'object' || !('tag_name' in data) || typeof data.tag_name !== 'string' ||
    ('draft' in data && data.draft) || ('prerelease' in data && data.prerelease)) throw new Error('无效的发布版本。');
  const version = stableVersion.exec(data.tag_name)?.[1];
  const local = stableVersion.exec(installed)?.[1];
  if (!version || !local) throw new Error('无法识别版本号。');
  const current = local.split('.').map(Number);
  const difference = version.split('.').map((n, i) => Number(n) - current[i]).find(n => n !== 0);
  if (!difference || difference < 0) return { status: 'current' };
  const msi = `Code-Workbench-${version}-x64.msi`;
  const available = 'assets' in data && Array.isArray(data.assets) && data.assets.some(a => a?.name === msi && a.state === 'uploaded' && Number.isSafeInteger(a.size) && a.size > 0);
  return { status: available ? 'available' : 'release-page', version,
    notes: 'body' in data && typeof data.body === 'string' ? data.body.trim().slice(0, 12000) : '',
    url: available ? `${releaseBase}/download/${data.tag_name}/${msi}` : `${releaseBase}/tag/${data.tag_name}` };
}

export async function checkRelease(version: string, request: (url: string, options: RequestInit) => Promise<Response>): Promise<Update> {
  const response = await request(`https://api.github.com/repos/${repository}/releases/latest`, {
    credentials: 'omit', redirect: 'error', headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error('无法获取发布版本。');
  return describeRelease(version, await response.json());
}
