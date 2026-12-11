export function updatePayload(info) {
  if (!info?.updatable || !info.cliVersion || !info.latest) return null;
  if (info.updateMode === 'versioned') return { version: info.latest };
  if (info.updateMode === 'simple') return {};
  return null;
}
