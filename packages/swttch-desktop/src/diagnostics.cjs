// Host diagnostics deliberately exclude query strings, headers and bodies.
function createDiagnostics(write) {
  const levels = {debug: 0, info: 1, warn: 2, error: 3};
  let enabled = false, minimum = levels.info;
  const log = (level, fields) => {
    if (enabled && levels[level] >= minimum) write(JSON.stringify({time: new Date().toISOString(), level, ...fields}) + '\n');
  };
  return {
    configure(settings) { enabled = settings.debugMode === true; minimum = levels[settings.logLevel] ?? levels.info; },
    request(req, res) {
      if (!enabled) return;
      const started = Date.now(), fields = {method: req.method, path: req.url.split('?')[0]};
      log('debug', {...fields, event: 'request'});
      res.once('finish', () => log(res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info', {...fields, event: 'response', status: res.statusCode, durationMs: Date.now() - started}));
    },
  };
}
module.exports = {createDiagnostics};
