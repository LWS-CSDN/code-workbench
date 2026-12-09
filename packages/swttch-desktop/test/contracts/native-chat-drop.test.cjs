const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

test('native drops reach the exact chat socket without changing ordinary WebSocket messages', () => {
  const window = new EventTarget(); window.top = {}; window.location = { href: 'http://127.0.0.1:3030/sessions/new', origin: 'http://127.0.0.1:3030' };
  class Socket extends EventTarget { constructor(url, protocols) { super(); this.url = url; this.protocols = protocols; } }
  window.WebSocket = Socket; window.MessageEvent = MessageEvent; window.URL = URL;
  runInNewContext('(' + readFileSync(join(__dirname, '../../src-tauri/native/bridge.js'), 'utf8') + ')(window, document)', { window, document: {} });
  const chat = new window.WebSocket('ws://127.0.0.1:3030/ws?env=BROWSER', ['ccg-auth', 'opaque']);
  const unrelated = new window.WebSocket('ws://127.0.0.1:3030/another');
  const received = [], other = []; chat.addEventListener('message', event => received.push(JSON.parse(event.data))); unrelated.addEventListener('message', event => other.push(event.data));
  chat.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'ACK', payload: { future: true } }) }));
  const entries = [{ path: '/project 🚀/file.txt', type: 'file' }, { path: '/another/folder', type: 'folder' }];
  window.dispatchEvent(new CustomEvent('swttch-native-drop', { detail: entries }));
  assert.deepEqual(received, [{ type: 'ACK', payload: { future: true } }, { type: 'NATIVE_DROP_ENTRIES', payload: { entries } }]);
  assert.deepEqual(other, []); assert.deepEqual(chat.protocols, ['ccg-auth', 'opaque']);
  chat.dispatchEvent(new Event('close')); window.dispatchEvent(new CustomEvent('swttch-native-drop', { detail: entries }));
  assert.equal(received.length, 2, 'closed sockets no longer consume drops');
});

test('native image drops retain their original bytes for the existing inline upload flow', () => {
  const window = new EventTarget(); window.top = {}; window.location = { href: 'http://localhost:3030/sessions/new' };
  window.WebSocket = class extends EventTarget {};
  Object.assign(window, { URL, File, Uint8Array, atob });
  window.DataTransfer = class { constructor() { this.files=[]; this.items={add:file=>this.files.push(file)}; } };
  window.DragEvent = class extends Event { constructor(type, options) { super(type, options); this.dataTransfer=options.dataTransfer; } };
  runInNewContext('(' + readFileSync(join(__dirname, '../../src-tauri/native/bridge.js'), 'utf8') + ')(window, document)', { window, document: {} });
  let drop; window.addEventListener('drop', event => { drop=event; });
  window.dispatchEvent(new CustomEvent('swttch-native-drop', { detail: [{ path: '/image.png', type: 'file', name: 'image.png', mime: 'image/png', data: 'aW1hZ2UgYnl0ZXM=' }] }));
  assert.equal(drop.dataTransfer.files[0].name, 'image.png'); assert.equal(drop.dataTransfer.files[0].type, 'image/png');
  return drop.dataTransfer.files[0].text().then(text => assert.equal(text, 'image bytes'));
});

test('native shell routes drops to the iframe under the cursor and project dialogs own folder drops', () => {
  const window = new EventTarget(); window.top=window; window.CustomEvent=CustomEvent; window.__TAURI_INTERNALS__={invoke:()=>Promise.resolve()};
  let modal=false; const frame=new EventTarget(); const received=[],folders=[];
  frame.addEventListener('swttch-native-drop', event=>received.push(event.detail)); window.addEventListener('swttch-directory-drop', event=>folders.push(event.detail));
  const document={addEventListener(){},querySelector:()=>modal?{}:null,elementFromPoint:(x,y)=>x===100&&y===200?{tagName:'IFRAME',contentWindow:frame}:null};
  runInNewContext('(' + readFileSync(join(__dirname, '../../src-tauri/native/bridge.js'), 'utf8') + ')(window, document)', { window, document });
  const entries=[{path:'/folder',type:'folder'}];
  window.__swttchNativeDrop(entries,{x:100,y:200}); window.__swttchNativeDrop(entries,{x:1,y:2});
  assert.equal(received.length,1); assert.equal(received[0][0].path,'/folder');
  modal=true;window.__swttchNativeDrop(entries,{x:100,y:200});
  assert.equal(folders.length,1); assert.equal(folders[0][0],'/folder'); assert.equal(received.length,1);
});
