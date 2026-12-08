// Test-only: use fixed stage names, never serialize renderer state or request payloads.
const { performance } = require('node:perf_hooks');
const stage = name => process.stdout.write(`@wb-stage ${name}\n`);
function watchElectron(child, scenario, timeoutMs) {
  const start = performance.now();
  let last = 'spawn-requested', at = 0, watchdog = false, pending = '', output = '';
  const elapsed = () => Math.round(performance.now() - start);
  const append = chunk => { output = (output + chunk).slice(-8192); };
  child.stdout.setEncoding('utf8').on('data', chunk => {
    append(chunk);
    const lines = (pending + chunk).split('\n');
    pending = lines.pop().slice(-256);
    for (const line of lines) {
      const match = /^@wb-stage ([a-z0-9-]{1,64})\r?$/.exec(line);
      if (match) { last = match[1]; at = elapsed(); }
    }
  });
  child.stderr.setEncoding('utf8').on('data', append);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { watchdog = true; child.kill(); }, timeoutMs);
    function finish(code, signal, error) {
      clearTimeout(timer);
      if (code === 0 && !watchdog && !error) return resolve();
      reject(new Error(`${scenario}: stage=${last} at=${at}ms elapsed=${elapsed()}ms code=${code} signal=${signal} watchdog=${watchdog} limit=${timeoutMs}ms\n${output}`, { cause: error }));
    }
    child.once('error', error => finish(null, null, error));
    child.once('close', (code, signal) => finish(code, signal));
  });
}
module.exports = { stage, watchElectron };
