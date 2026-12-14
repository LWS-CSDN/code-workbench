const fs = require('node:fs');
const path = require('node:path');
const messages = require('./zh-native.json');

// One device language per desktop process. Initialize before constructing the backend,
// and update after device preferences commit, even if plugin propagation fails.
const locale = `use std::sync::atomic::{AtomicBool, Ordering};
static CHINESE: AtomicBool = AtomicBool::new(false);
pub fn configure(values: &serde_json::Value) {
    CHINESE.store(values["general"]["language"] == "chinese", Ordering::Relaxed);
}
pub fn chinese() -> bool { CHINESE.load(Ordering::Relaxed) }
pub fn text(original: &'static str, translated: &'static str) -> &'static str {
    if chinese() { translated } else { original }
}
`;
const menu = { about:'关于 Code Workbench',undo:'撤销',redo:'重做',cut:'剪切',copy:'复制',paste:'粘贴',select_all:'全选',fullscreen:'全屏' };

module.exports = root => {
  const dir = path.join(root,'packages/swttch-desktop/src-tauri/src');
  const pending = new Map();
  const seen = new Set();
  for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.rs') && name !== 'locale.rs')) {
    const target = path.join(dir,file);
    const source = fs.readFileSync(target,'utf8');
    const tests = source.indexOf('#[cfg(test)]');
    let code = tests < 0 ? source : source.slice(0, tests);
    const change = (from,to) => {
      if (code.includes(to)) return;
      if (!code.includes(from)) throw new Error(`Missing ${file}: ${from}`);
      code = code.replace(from, () => to);
    };
    if (file === 'lib.rs') change('pub mod api;', 'pub mod locale;\npub mod api;');
    if (file === 'store.rs') change('"general":{"language":"english"', '"general":{"language":"chinese"');
    if (file === 'service.rs') change('let store = Store::open(home).await?;', `let store = Store::open(home).await?;
        if let Ok(settings) = store.settings().await {
            crate::locale::configure(&settings["values"]);
        }`);
    if (file === 'api.rs') change('let values = result["values"].clone();', `let values = result["values"].clone();
        crate::locale::configure(&values);`);
    if (file === 'desktop.rs') {
      for (const [id, label] of Object.entries(menu)) {
        const prefix = `PredefinedMenuItem::${id}(app, `;
        change(prefix + 'None', prefix + `if swttch_desktop_host::locale::chinese() { Some("${label}") } else { None }`);
      }
    }
    if (file === 'project_import.rs') {
      for (const [macro, original, translated] of [
        ['anyhow::anyhow','프로젝트 파일 {}행을 읽지 못했습니다.','无法读取项目文件的第 {} 行。'],
        ['format','프로젝트 파일 {}행의 경로가 올바르지 않습니다.','项目文件第 {} 行的路径无效。']
      ]) {
        const call = text => `${macro}!("${text}", index + 1)`;
        change(call(original), `if crate::locale::chinese() { ${call(translated)} } else { ${call(original)} }`);
      }
    }
    // Only whole, reviewed string literals; never rewrite a path, payload or protocol key.
    const host = ['desktop.rs','workbench_update.rs'].includes(file) ? 'swttch_desktop_host' : 'crate';
    code = code.replace(/"([^"\r\n]*)"/gu, (literal, key, offset) => {
      if (!Object.hasOwn(messages,key)) return literal;
      seen.add(key);
      const prefix = `${host}::locale::text(`;
      if (code.slice(0,offset).endsWith(prefix)) return literal;
      return `${prefix}${literal}, ${JSON.stringify(messages[key])})`;
    });
    const result = code + (tests < 0 ? '' : source.slice(tests));
    if (result !== source) pending.set(target,result);
  }
  const unused = Object.keys(messages).filter(key => !seen.has(key));
  if (unused.length) throw new Error(`Missing native messages: ${unused.join(', ')}`);
  for (const [target,code] of pending) fs.writeFileSync(target,code);
  fs.writeFileSync(path.join(dir,'locale.rs'),locale);
};
