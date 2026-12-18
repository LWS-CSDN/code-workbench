'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { isUtf8 } = require('node:buffer');

const paths = Object.freeze({
  main: 'CLAUDE.md',
  development: '.claude/rules/development.md',
  testing: '.claude/rules/testing.md',
  'database-performance': '.claude/rules/database-performance.md',
  'git-workflow': '.claude/rules/git-workflow.md',
});
const active = new Set();
const reserved = /<!--\s*cw-rule\b/i;
const marker = /^<!-- cw-rule:(begin|end) ([A-Za-z0-9_-]+) -->$/;

function checkDirectory(dir, create = false) {
  const stat = fs.lstatSync(dir, {throwIfNoEntry:false});
  if (!stat && create) return false;
  if (!stat?.isDirectory() || stat.isSymbolicLink()) throw Error(`项目路径无效或包含链接、目录联接 ${dir}`);
  return true;
}

function checkRoot(dir) {
  for (let current = dir; ; current = path.dirname(current)) {
    checkDirectory(current);
    if (path.dirname(current) === current) break;
  }
}

function readFile(dir, name, created) {
  checkRoot(dir);
  let parent = dir;
  for (const part of name.split('/').slice(0,-1)) {
    parent = path.join(parent,part);
    if (!checkDirectory(parent,true)) {
      if (!created) return null;
      fs.mkdirSync(parent);
      created.push(parent);
    }
  }
  const file = path.join(dir,name);
  const stat = fs.lstatSync(file, {throwIfNoEntry:false});
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1) throw Error(`拒绝链接或非常规文件 ${file}`);
  const bytes = fs.readFileSync(file);
  if (!isUtf8(bytes)) throw Error(`文件不是有效 UTF-8 ${file}`);
  return bytes.toString('utf8');
}

// Keep offsets into the original string so unmanaged text is never re-encoded line by line.
function parse(source, group, seen) {
  const blocks = [];
  const name = paths[group];
  const invalid = () => Object.assign(Error(`${name} 规则标记损坏或重复，请手工修复后刷新`), {
    damaged: {name,source},
  });
  let open;
  const lines = /[^\n]*(?:\n|$)/g;
  lines.lastIndex = source.startsWith('\ufeff') ? 1 : 0;
  while (lines.lastIndex < source.length) {
    const {0:raw,index} = lines.exec(source);
    if (!reserved.test(raw)) continue;
    const match = marker.exec(raw.replace(/\r?\n$/, ''));
    if (!match) throw invalid();
    const [,kind,id] = match;
    if (kind === 'begin') {
      if (open || seen.has(id)) throw invalid();
      seen.add(id);
      open = {id,start:index,body:lines.lastIndex};
    } else {
      if (open?.id !== id) throw invalid();
      const text = source.slice(open.body,index).replace(/\r?\n$/, '').replaceAll('\r\n','\n');
      blocks.push({start:open.start,end:lines.lastIndex,rule:{id,group,text}});
      open = null;
    }
  }
  if (open) throw invalid();
  return blocks;
}

function snapshot(dir) {
  const seen = new Set(), rules = [], files = [];
  const hash = createHash('sha256');
  for (const [group,name] of Object.entries(paths)) {
    const original = readFile(dir,name);
    hash.update(JSON.stringify([name,original]));
    const blocks = parse(original ?? '',group,seen);
    rules.push(...blocks.map(block => block.rule));
    files.push({group,name,original,blocks,file:path.join(dir,name)});
  }
  return {files, result:{rules,digest:hash.digest('hex')}};
}

function readProject(dir) {
  return snapshot(path.resolve(dir)).result;
}

function render({group,original,blocks}, rules) {
  const source = original ?? '';
  const pending = new Map(rules.filter(r => r.group === group).map(r => [r.id,r.text]));
  const eol = source.match(/\r?\n/)?.[0] ?? '\n';
  const block = (id,text) => `<!-- cw-rule:begin ${id} -->${eol}${text.replaceAll('\n',eol)}${eol}<!-- cw-rule:end ${id} -->`;
  let output = '', offset = 0;
  for (const {start,end,rule} of blocks) {
    output += source.slice(offset,start);
    if (pending.has(rule.id)) {
      const text = pending.get(rule.id);
      const raw = source.slice(start,end);
      output += text === rule.text ? raw : block(rule.id,text) + (raw.match(/\r?\n$/)?.[0] ?? '');
      pending.delete(rule.id);
    }
    offset = end;
  }
  output += source.slice(offset);
  for (const [id,text] of pending) {
    if (output && output !== '\ufeff' && !output.endsWith('\n')) output += eol;
    output += block(id,text) + eol;
  }
  return output;
}

function validate(rules) {
  const ids = new Set();
  return rules.map(({id,group,text}) => {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id) || ids.has(id) ||
        typeof group !== 'string' || !Object.hasOwn(paths,group) || typeof text !== 'string' || reserved.test(text)) {
      throw Error('规则 ID、分组、文本或标记无效');
    }
    ids.add(id);
    return {id,group,text:text.replaceAll('\r\n','\n')};
  });
}

function apply(dir,digest,rules,saveBaseline) {
  const {files,result} = snapshot(dir);
  const changed = name => Error(`项目文件已变更，请刷新预览 ${name}`);
  if (result.digest !== digest) throw changed('');
  const created = [], staged = [], applied = [];
  const check = (item,expected) => {
    if (readFile(dir,item.name) !== expected) throw changed(item.name);
  };
  const relative = file => path.relative(dir,file).split(path.sep).join('/');
  const failed = [];
  function install(src,file) {
    checkRoot(path.dirname(file));
    try {
      try { fs.linkSync(src,file); }
      catch (error) {
        if (error.code === 'EEXIST') throw error;
        if (!src.endsWith('.bak') && !['ENOTSUP','EOPNOTSUPP','ENOSYS','EPERM','EXDEV','EINVAL','UNKNOWN'].includes(error.code)) throw error;
        fs.copyFileSync(src,file,fs.constants.COPYFILE_EXCL);
      }
    } catch (error) {
      if (error.code === 'EEXIST') throw changed(relative(file));
      throw error;
    }
  }
  function replace(item,temp,expected,content,rollback = false) {
    if (temp && readFile(dir,relative(temp)) !== content) throw changed(item.name);
    check(item,expected);
    // Verify the actual displaced file, then claim the vacant name exclusively.
    const backup = expected === null ? null : `${item.file}.${randomUUID()}.bak`;
    if (backup) fs.renameSync(item.file,backup);
    try {
      if (backup && readFile(dir,relative(backup)) !== expected) throw changed(item.name);
      if (temp) install(temp,item.file);
    } catch (error) {
      if (backup) {
        try { install(backup,item.file); fs.unlinkSync(backup); }
        catch { failed.push(item.file,backup); }
      }
      throw error;
    }
    if (!rollback) applied.push(item);
    if (backup) {
      staged.push({temp:backup,item});
      fs.unlinkSync(backup);
    }
    if (temp) fs.unlinkSync(temp);
  }
  function stage(item,content) {
    const temp = `${item.file}.${randomUUID()}.tmp`;
    const fd = fs.openSync(temp,'wx', item.original === null ? 0o600 : fs.statSync(item.file).mode);
    staged.push({temp,item});
    try { fs.writeFileSync(fd,content); } finally { fs.closeSync(fd); }
    return temp;
  }
  try {
    for (const item of files) {
      item.next = render(item,rules);
      if (item.next === (item.original ?? '')) continue;
      if (readFile(dir,item.name,created) !== item.original) throw changed(item.name);
      item.temp = stage(item,item.next);
    }
    for (const item of files) {
      if (!item.temp) continue;
      replace(item,item.temp,item.original,item.next);
    }
    const saved = snapshot(dir);
    for (const [index,item] of files.entries()) {
      if (saved.files[index].original !== (item.temp ? item.next : item.original)) throw changed(item.name);
    }
    saveBaseline();
    return saved.result;
  } catch (error) {
    for (const item of applied.reverse()) {
      try {
        checkRoot(path.dirname(item.file));
        fs.rmSync(item.temp,{force:true});
        check(item,item.next);
        const temp = item.original === null ? null : stage(item,item.original);
        replace(item,temp,item.next,item.original,true);
      } catch { failed.push(item.file); }
    }
    for (const {temp,item} of staged) {
      try {
        checkRoot(path.dirname(item.file));
        fs.rmSync(temp,{force:true});
      } catch { failed.push(temp); }
    }
    for (const folder of created.reverse()) {
      try { checkRoot(folder); fs.rmdirSync(folder); }
      catch (e) { if (e.code !== 'ENOTEMPTY') failed.push(folder); }
    }
    if (failed.length) throw Error(`${error.message}，未恢复路径 ${failed.join('、')}`, {cause:error});
    throw error;
  }
}

function writeProject(dir,digest,rules,saveBaseline) {
  dir = path.resolve(dir);
  const key = process.platform === 'win32' ? dir.toLowerCase() : dir;
  if (active.has(key)) throw Error('项目正在写入');
  active.add(key);
  try { return apply(dir,digest,validate(rules),saveBaseline); }
  finally { active.delete(key); }
}

module.exports = { paths, readProject, writeProject };
