const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const ts = require('typescript');

test('preload reads the local catalog through a parameterless IPC call', async () => {
  const source = readFileSync(require.resolve('../src/preload.ts'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  const catalog = { available: true, models: [{ value: 'local-test', label: 'Local test' }] };
  let bridge;
  const electron = {
    contextBridge: { exposeInMainWorld: (_, api) => { bridge = api; } },
    ipcRenderer: { invoke: async (...args) => {
      assert.deepEqual(args, ['workbench:model-catalog']);
      return catalog;
    } },
  };
  vm.runInNewContext(compiled.outputText, { exports: {}, require: name => {
    assert.equal(name, 'electron');
    return electron;
  } });
  assert.deepEqual(await bridge.catalog(), catalog);
  assert.equal('saveKey' in bridge || 'testConnection' in bridge, false);
});
