const fs = require('node:fs');
const path = require('node:path');
const messages = require('./zh-native.json');

// One device language per desktop process. Initialize before constructing the backend,
// and update after device preferences commit, even if plugin propagation fails.
const locale = `use std::sync::LazyLock;
use tokio::sync::watch;
static CHINESE: LazyLock<watch::Sender<bool>> = LazyLock::new(|| watch::channel(true).0);
pub fn subscribe() -> watch::Receiver<bool> { CHINESE.subscribe() }
pub fn configure(values: &serde_json::Value) {
    let next = values["general"]["language"] == "chinese";
    CHINESE.send_if_modified(|current| {
        let changed = next != *current;
        *current = next;
        changed
    });
}
pub fn chinese() -> bool { *CHINESE.borrow() }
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
    if (file === 'service.rs') {
      const loaded = '*self.store.plugin.write().await = settings["settings"].clone();';
      change(loaded, `${loaded}
                if let Ok(effective) = self.store.settings().await {
                    crate::locale::configure(&effective["values"]);
                }`);
    }
    if (file === 'api.rs') change('let values = result["values"].clone();', `let values = result["values"].clone();
        crate::locale::configure(&values);`);
    if (file === 'desktop.rs') {
      if (!code.includes('fn install_menu(')) {
        const block = code.match(/let menu = Menu::with_items\([\s\S]*?app\.set_menu\(menu\)\?;/)?.[0];
        if (!block) throw new Error('Desktop menu definition changed');
        change(block, `let mut language = swttch_desktop_host::locale::subscribe();
            install_menu(app.handle())?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                while language.changed().await.is_ok() {
                    if let Err(error) = install_menu(&handle) {
                        eprintln!("Unable to refresh desktop menu: {error}");
                    }
                }
            });`);
        code += `\nfn install_menu(app: &tauri::AppHandle) -> tauri::Result<()> {
    ${block}
    Ok(())
}\n`;
      }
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
