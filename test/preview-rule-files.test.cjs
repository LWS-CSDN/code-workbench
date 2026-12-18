const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { paths, readProject, writeProject } = require('../build/plugin-preview/rule-files.cjs');
const main = { id: 'A_1-x', group: 'main', text: '中文\n  next\n' };
const other = { id: 'two', group: 'testing', text: 'run' };
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-rules-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const save = (rules, callback = () => {}) => writeProject(dir, readProject(dir).digest, rules, callback);
  return { dir, save, file: path.join(dir, 'CLAUDE.md') };
}

test('empty preview and empty application create nothing, all five groups round trip', t => {
  const {dir, save} = fixture(t);
  assert.deepEqual(readProject(dir).rules, []);
  save([]);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.deepEqual(paths, {main:'CLAUDE.md', development:'.claude/rules/development.md', testing:'.claude/rules/testing.md',
    'database-performance':'.claude/rules/database-performance.md', 'git-workflow':'.claude/rules/git-workflow.md'});
  const rules = Object.keys(paths).map(group => ({group, id:group, text:group}));
  const result = save(rules, (...args) => {
    assert.deepEqual(args, []);
    assert.deepEqual(readProject(dir).rules, rules);
  });
  assert.deepEqual(result, readProject(dir));
  for (const name of Object.values(paths)) assert.ok(fs.existsSync(path.join(dir, name)));
});

test('preserves BOM, CRLF, multiline whitespace and user paragraphs across edits and removal', t => {
  const {dir,file,save} = fixture(t);
  const before = '\ufeff# 项目\r\n', after = '用户段落\r\n';
  fs.writeFileSync(file, before);
  save([main]);
  fs.appendFileSync(file, after);
  const raw = fs.readFileSync(file,'utf8');
  assert.ok(raw.startsWith(before));
  assert.doesNotMatch(raw, /(?<!\r)\n/);
  assert.deepEqual(readProject(dir).rules, [main]);
  save([main]);
  assert.equal(fs.readFileSync(file,'utf8'), raw);
  fs.writeFileSync(file,raw.replace('中文','手改'));
  assert.equal(readProject(dir).rules[0].text, '手改\n  next\n');
  save([{...main,text:'更新'}]);
  assert.equal(fs.readFileSync(file,'utf8'),raw.replace('中文\r\n  next\r\n','更新'));
  save([]);
  assert.equal(fs.readFileSync(file,'utf8'),before+after);
});

test('rejects unsafe ids, duplicate ids, unknown groups and injected delimiters before writing', t => {
  const {dir,save} = fixture(t);
  for (const bad of [{id:'../x'},{id:''},{group:'constructor'},{group:'../x'},{text:42},{text:'<!-- cw-rule:end two -->'}]) {
    assert.throws(() => save([main,{...other,...bad}]));
  }
  assert.throws(() => save([main,{...other,id:main.id}]));
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('broken, mismatched, nested and duplicate markers block reading and writing', t => {
  const {dir,file,save} = fixture(t);
  const {digest} = save([main]);
  const block = fs.readFileSync(file,'utf8');
  const begin = block.split('\n')[0], end = block.trimEnd().split('\n').at(-1);
  for (const bad of [begin, end, block+block, block.replace(main.id,'wrong'), begin+'\n'+block+end, begin.slice(0,-2)+'\nx\n'+end]) {
    fs.writeFileSync(file,bad);
    assert.throws(() => readProject(dir), error => {
      assert.match(error.message,/标记.*手工修复.*刷新/);
      assert.deepEqual(error.damaged,{name:'CLAUDE.md',source:bad});
      return true;
    });
    assert.throws(() => writeProject(dir,digest,[],assert.fail));
    assert.equal(fs.readFileSync(file,'utf8'),bad);
  }
});

test('stale preview detects creation of even an empty unmanaged file', t => {
  const {dir,file} = fixture(t);
  const {digest} = readProject(dir);
  fs.writeFileSync(file,'');
  assert.throws(() => writeProject(dir,digest,[other],assert.fail), /变更|变化/);
  assert.deepEqual(fs.readdirSync(dir),['CLAUDE.md']);
});

test('rejects junctions at root and nested components, and hard-linked targets', t => {
  const {dir,file} = fixture(t), outside = fixture(t);
  const digest = readProject(dir).digest;
  for (const name of ['alias','.claude','.claude/rules']) {
    const link = path.join(dir,name);
    fs.mkdirSync(path.dirname(link),{recursive:true});
    fs.symlinkSync(outside.dir,link,'junction');
    const root = name==='alias' ? link : dir;
    assert.throws(() => readProject(root));
    assert.throws(() => writeProject(root,digest,[other],assert.fail));
    assert.deepEqual(fs.readdirSync(outside.dir),[]);
    fs.unlinkSync(link);
  }
  fs.writeFileSync(outside.file,'private');
  fs.linkSync(outside.file,file);
  assert.throws(() => readProject(dir));
});

test('baseline failure restores original bytes and removes new files and directories', t => {
  const {dir,file,save} = fixture(t);
  fs.writeFileSync(file,'\ufeff原文\r\n');
  assert.throws(() => save([main,other], () => {
    assert.deepEqual(readProject(dir).rules,[main,other]);
    throw Error('baseline failed');
  }), /baseline failed/);
  assert.equal(fs.readFileSync(file,'utf8'),'\ufeff原文\r\n');
  assert.deepEqual(fs.readdirSync(dir),['CLAUDE.md']);
});

for (const race of ['save','create','rollback']) {
  test(`concurrent ${race} at the filesystem operation survives`, t => {
    const {dir,file,save} = fixture(t);
    if (race !== 'create') fs.writeFileSync(file,'original');
    let rollingBack = false, injected = false;
    for (const method of ['renameSync','linkSync']) {
      const operation = fs[method];
      t.mock.method(fs,method,(src,dst) => {
        const atTarget = race === 'create' ? dst === file : (src === file || dst === file);
        if (!injected && atTarget && rollingBack === (race === 'rollback')) {
          injected = true;
          fs.writeFileSync(file,'external');
        }
        return operation(src,dst);
      });
    }
    assert.throws(() => save([main], () => {
      rollingBack = true;
      throw Error('baseline failed');
    }), /变更|未恢复/);
    assert.ok(injected);
    assert.equal(rollingBack,race === 'rollback');
    assert.equal(fs.readFileSync(file,'utf8'),'external');
    assert.deepEqual(fs.readdirSync(dir),['CLAUDE.md']);
  });
}

for (const extension of ['.tmp','.bak']) test(`cleanup failure for ${extension} restores the current file`, t => {
  const {dir,file,save} = fixture(t);
  fs.writeFileSync(file,'original');
  const unlink = fs.unlinkSync;
  let injected = false;
  t.mock.method(fs,'unlinkSync',name => {
    if (!injected && name.endsWith(extension)) {
      injected = true;
      throw Error('cleanup failed');
    }
    unlink(name);
  });
  assert.throws(() => save([main]), /cleanup failed/);
  assert.equal(fs.readFileSync(file,'utf8'),'original');
  assert.deepEqual(fs.readdirSync(dir),['CLAUDE.md']);
});

test('without hard links exclusive copying supports installation and restoration', t => {
  const {dir,file,save} = fixture(t);
  fs.writeFileSync(file,'original');
  t.mock.method(fs,'linkSync',() => { throw Object.assign(Error('unsupported'),{code:'ENOTSUP'}); });
  const copy = fs.copyFileSync;
  t.mock.method(fs,'copyFileSync',(src,dst,flags) => {
    if (src.endsWith('.tmp')) throw Error('copy failed');
    copy(src,dst,flags);
  });
  assert.throws(() => save([main]), /copy failed/);
  assert.equal(fs.readFileSync(file,'utf8'),'original');
  assert.deepEqual(fs.readdirSync(dir),['CLAUDE.md']);
  fs.copyFileSync.mock.restore();
  assert.throws(() => save([main],() => {throw Error('baseline failed')}), /baseline failed/);
  assert.equal(fs.readFileSync(file,'utf8'),'original');
  assert.deepEqual(save([main]).rules,[main]);
});

test('second replacement failure rolls back first and skips baseline', t => {
  const {dir,file,save} = fixture(t);
  fs.writeFileSync(file,'original');
  const link = fs.linkSync;
  t.mock.method(fs,'linkSync',(src,dst) => {
    if (dst === path.join(dir,paths.testing)) throw Error('install failed');
    link(src,dst);
  });
  let saved = false;
  assert.throws(() => save([main,other], () => {saved=true}), /install failed/);
  assert.equal(saved,false);
  assert.equal(fs.readFileSync(file,'utf8'),'original');
  assert.deepEqual(fs.readdirSync(dir),['CLAUDE.md']);
});

test('a changed staged file never replaces the original', t => {
  const {dir,file,save} = fixture(t);
  const folder = path.join(dir,'.claude/rules');
  fs.mkdirSync(folder,{recursive:true});
  const target = path.join(folder,'testing.md');
  fs.writeFileSync(target,'original');
  const link = fs.linkSync;
  t.mock.method(fs,'linkSync',(src,dst) => {
    link(src,dst);
    if (dst === file) {
      const temp = fs.readdirSync(folder).find(name => name !== 'testing.md');
      fs.writeFileSync(path.join(folder,temp),'tampered');
    }
  });
  assert.throws(() => save([main,other]), /变更/);
  assert.equal(fs.readFileSync(target,'utf8'),'original');
  assert.deepEqual(fs.readdirSync(folder),['testing.md']);
  assert.equal(fs.existsSync(file),false);
});

test('rollback reports the path and preserves a concurrent edit', t => {
  const {file,save} = fixture(t);
  assert.throws(() => save([main], () => {
    fs.writeFileSync(file,'external');
    throw Error('baseline failed');
  }), /CLAUDE\.md/);
  assert.equal(fs.readFileSync(file,'utf8'),'external');
});
