const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');

const original = '  第一行\n第二行  ';
if (process.versions.electron) {
  const { app } = require('electron');
  const [, , phase, profile] = process.argv;
  app.setPath('userData', profile);
  app.once('browser-window-created', (_event, window) => {
    window.webContents.once('did-finish-load', async () => {
      try {
        const evaluate = code => window.webContents.executeJavaScript(code);
        while (await evaluate(`document.getElementById('reset').disabled`)) await delay(10);
        const input = text => evaluate(`(() => { const el = document.getElementById('prompt'); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input')); })()`);
        const open = async id => {
          await evaluate(`document.getElementById('history_toggle').click(); document.querySelector('#history_list [data-session-id="${id}"]').click()`);
          while (await evaluate(`!document.getElementById('history').hidden`)) await delay(10);
        };
        const value = () => evaluate(`document.getElementById('prompt').value`);
        if (phase === 'write') {
          const status = await evaluate(`document.getElementById('workspace_status').innerText`);
          assert.match(status, /已备份/);
          await input(original);
          assert.equal(await evaluate('window.workbench.setMinimizeToTray(true)'), '');
          window.minimize();
          for (let i = 0; i < 100 && window.isVisible(); i++) await delay(10);
          assert.equal(window.isVisible(), false, 'native minimize must hide the window in the tray');
          app.emit('second-instance');
          assert.equal(window.isVisible(), true);
          assert.equal(await value(), original);
          await open('beta');
          await input('   ');
        } else {
          if (phase === 'clear') {
            assert.equal(await value(), '   ');
            await open('alpha');
            assert.equal(await value(), original);
            await input('');
          } else {
            assert.equal(await value(), '');
            await open('beta');
            assert.equal(await value(), '   ');
          }
        }
        window.close();
      } catch (error) { console.error(error); app.exit(1); }
    });
  });
  require('../dist/main.js');
} else {
  require('node:test').test('real app restores independent drafts across immediate window closure and restart', async () => {
    const profile = await mkdtemp(join(tmpdir(), 'workbench-draft-restart-'));
    try {
      await writeFile(join(profile, 'drafts.json'), '{');
      const openIds = ['alpha', 'beta'];
      await writeFile(join(profile, 'sessions.json'), JSON.stringify({ version: 1, activeId: 'alpha', openIds,
        history: openIds.map(id => ({ id, folder: profile, turns: [], updatedAt: 1 })) }));
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      for (const phase of ['write', 'clear', 'verify']) {
        await promisify(execFile)(require('electron'), [__filename, phase, profile, `--user-data-dir=${profile}`], { env, timeout: 45000 });
      }
    } finally { await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
  });
}
