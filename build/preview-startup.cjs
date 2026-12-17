// This fast path only postpones cleanup. Never use PID existence to authorize
// termination or session reuse. A recycled pair waits until a later launch.
function deferLivePair(entry, platform, self, alive) {
  if (platform !== 'win32') return false;
  const owner = entry.owner?.pid;
  const valid = pid => Number.isSafeInteger(pid) && pid > 1 && pid !== self;
  return valid(owner) && valid(entry.pid) && owner !== entry.pid && alive(owner) && alive(entry.pid);
}

function patch(source) {
  const start = 'async function sweepOrphanCliProcesses() {';
  const loop = 'for (const entry of readCliEntries()) {\n    const state = cliState(entry);';
  const pos = source.indexOf(start);
  const end = source.indexOf('\n}',pos);
  const sweep = source.slice(pos,end);
  if (pos < 0 || end < 0 || source.lastIndexOf(start) !== pos || sweep.split(loop).length !== 2 || !sweep.includes('let skipped = 0;')) {
    throw new Error('未识别的启动清理逻辑，停止打包。');
  }
  const optimized = sweep.replace(loop, `for (const entry of readCliEntries()) {
    if (deferLivePair(entry, process.platform, process.pid, pidAlive)) {
      skipped++;
      continue;
    }
    const state = cliState(entry);`);
  return source.slice(0,pos) + deferLivePair.toString() + '\n' + optimized + source.slice(end);
}
module.exports = {patch,deferLivePair};
