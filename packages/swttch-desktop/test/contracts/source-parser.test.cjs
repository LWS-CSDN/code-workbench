const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { startProduct } = require('./product-fixture.cjs');

test('Rust transcript metadata matches the original parser across title and sidechain edge cases', async t => {
  const app = await startProduct(t, 'rust'); await app.bootstrap(); await app.login();
  const project = (await app.api('/desktop-api/projects', 'POST', { path: app.project })).body;
  const parser = await import(pathToFileURL(join(__dirname, '../../dist/session-source.mjs')));
  const directory = join(app.home, 'claude/projects', app.project.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(directory, { recursive: true });
  const prompt = { type: 'user', timestamp: '2026-11-01T00:00:00Z', message: { content: 'First prompt' } };
  const cases = [
    [], [prompt], [{ type: 'summary', summary: 'Summary' }, prompt, { type: 'custom-title', customTitle: 'Renamed' }],
    [{ ...prompt, message: { content: [{ type: 'text', text: 'Earlier' }, { type: 'text', text: 'Last block' }] } }],
    [{ ...prompt, message: { content: '<command-name>/init</command-name>' } }],
    [{ ...prompt, message: { content: '<system>ignore</system>' } }, { ...prompt, message: { content: 'Real prompt' } }],
    [{ type: 'system', isSidechain: true, timestamp: prompt.timestamp }, prompt],
    [{ type: 'attachment', isSidechain: false }, prompt],
    [{ ...prompt, isMeta: true }, { type: 'assistant', timestamp: prompt.timestamp }],
    [prompt, { type: 'summary', summary: '   ' }, { type: 'custom-title', customTitle: '   ' }],
    [prompt, { type: 'ai-title', aiTitle: 'Generated' }, { type: 'last-prompt', lastPrompt: 'Newest' }],
    ['malformed', prompt, { type: 'progress', timestamp: '2026-11-02T00:00:00Z' }],
  ];
  const entries = cases.map((rows, index) => {
    const uid = `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`;
    writeFileSync(join(directory, uid + '.jsonl'), rows.map(row => typeof row === 'string' ? row : JSON.stringify(row)).join('\n') + '\n');
    return { sessionId: uid, sessionDir: app.project, title: 'Fallback', original: { index } };
  });
  app.setSessions(entries);
  assert.equal((await app.api(`/desktop-api/projects/${project.id}/session-imports`, 'POST', {})).status, 201);
  const result = await app.api('/desktop-api/session-source-syncs', 'POST', { uids: entries.map(row => row.sessionId) });
  for (const [index, row] of result.body.results.entries()) {
    await t.test(`metadata case ${index}`, async () => {
      assert.equal(row.status, 'fulfilled', row.error);
      const source = join(directory, row.uid + '.jsonl');
      assert.deepEqual(row.session.data.sourceInfo, await parser.extractSessionInfo(source), 'sourceInfo');
      assert.deepEqual(row.session.data.sourceHead, await parser.scanHead(source), 'sourceHead');
      assert.deepEqual(row.session.data.sourceTail, await parser.scanTail(source), 'sourceTail');
    });
  }
});

for (const engine of ["node", "rust"]) test(`${engine}: finds original transcripts for emoji project paths`, async t => {
  const app = await startProduct(t, engine); await app.bootstrap(); await app.login();
  const path = join(app.home, "프로젝트 🚀"); mkdirSync(path);
  const project = (await app.api("/desktop-api/projects", "POST", { path })).body;
  const directory = join(app.home, "claude/projects", path.replace(/[^a-zA-Z0-9]/g, "-")); mkdirSync(directory, { recursive: true });
  const uid = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  writeFileSync(join(directory, uid + ".jsonl"), JSON.stringify({ type: "user", timestamp: "2026-11-28T00:00:00Z", message: { content: "Emoji project transcript" } }) + "\n");
  app.setSessions([{ sessionId: uid, sessionDir: path, title: "Fallback" }]);
  assert.equal((await app.api(`/desktop-api/projects/${project.id}/session-imports`, "POST", {})).status, 201);
  const result = await app.api("/desktop-api/session-source-syncs", "POST", { uids: [uid] });
  assert.equal(result.body.results[0].status, "fulfilled", result.body.results[0].error);
  assert.equal(result.body.results[0].session.data.sourceInfo.title, "Emoji project transcript");
});
