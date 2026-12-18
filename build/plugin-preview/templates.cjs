'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const groups=['development','testing','database-performance','git-workflow','main'];
const defaults=[
 ['skills',0,'接到任务先检查适用技能，中文专项技能仅在用户显式调用时使用。'],
 ['design',0,'先明确需求、验收条件和设计，再编码。'],
 ['tdd',1,'实现功能和修复缺陷前先写失败测试，验证失败原因后实现并回归。'],
 ['debug',1,'遇到异常先复现并定位根因。'],
 ['verify',1,'声称完成前运行验证命令，说明结果及未验证项。'],
 ['push',3,'用户请求推送时检查改动、暂存相关文件、提交、确认工作区干净后再推送。先确认范围不明的改动。'],
 ['commit',3,'提交使用中文 Conventional Commits。'],
 ['windows',0,'Windows 下区分 PowerShell 7 与 Git Bash，核对解释器、依赖和命令退出码。'],
 ['crud',2,`## 高性能 CRUD 前置设计
涉及数据库时，编码前按核心访问路径估算数据量与增长、读写比例、峰值并发，约定返回行数、SQL 次数预算和 P95 延迟目标。说明估算依据与验证方法。给出表结构与约束、参数化 SQL 或 ORM 实际 SQL、索引列顺序依据、事务边界和测试方案。
- 新增按参数上限和事务开销分批，用唯一约束或幂等键防重，避免循环逐条写库。
- 查询结合过滤、关联和排序设计索引，只取必要列，避免无必要的 SELECT *、无界列表及 N+1。限制页大小，稳定排序，深分页评估游标。
- 更新限定范围，只改必要字段，防止并发丢失更新，检查影响行数。
- 删除限定范围，明确保留策略与软删或物理删除，分批处理关联记录并支持中断恢复。
- 评估索引写入代价、锁等待、死锁重试与事务时长。缓存说明热点证据、失效与一致性方案，分库分表给出容量依据。
- 首版即在测试环境用代表性数据和并发核对执行计划、扫描行数、实际 SQL、次数、P95 和锁等待，对照目标记录差异。覆盖重复写入、并发更新、分页边界和批处理失败恢复。条件不足时标明未验证。`],
 ['impact',0,'修改公共模块前检查调用方和影响范围。'],
 ['secrets',0,'通过配置提供密钥、密码和环境地址，避免硬编码。'],
 ['modules',0,'保持模块职责清晰，复用已有实现。'],
 ['review',1,'重要功能完成后审查代码。'],
 ['migration',2,'数据库结构变更同时设计迁移、兼容和回滚方案。'],
 ['superpowers',4,'优先使用 Superpowers，已有 Superpowers-ZH 全局技能时复用，不重复加载。'],
 ['gitnexus',4,'用 GitNexus 分析代码关系和变更影响。'],
 ['zentao',4,'按需使用禅道管理需求和缺陷。'],['mcp',4,'构建 MCP 服务时使用 MCP Builder。'],['workflow',4,'多角色工作流使用 Workflow Runner。'],
 ...['code-review','commit-conventions','documentation','git-workflow'].map(s=>['chinese-'+s,4,`仅在用户显式调用时使用 chinese-${s}。`])
];
function initial(){return {id:'standard',name:'个人开发标准模板',rules:defaults.map(([id,g,text])=>({id,group:groups[g],text,enabled:g!==4||['superpowers','gitnexus'].includes(id)}))}}
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(id);
function validate(rules){
 if(!Array.isArray(rules)||new Set(rules.map(r=>r.id)).size!==rules.length||rules.some(r=>!validId(r.id)||!groups.includes(r.group)||typeof r.text!=='string'||!r.text.trim()||r.text.includes('\0')||typeof r.enabled!=='boolean'))throw Error('请检查规则内容、分组和编号');
 return rules;
}
function atomic(file,value){
 const tmp=file+'.'+randomUUID();
 try{fs.writeFileSync(tmp,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});fs.renameSync(tmp,file)}finally{fs.rmSync(tmp,{force:true})}
}
function library(profile){
 const file=path.join(profile,'templates.json');
 function load(){
  if(!fs.existsSync(file))return {rev:0,defaultId:'standard',items:[initial()]};
  try{
   const data=JSON.parse(fs.readFileSync(file,'utf8'));
   if(!Number.isSafeInteger(data.rev)||!Array.isArray(data.items)||new Set(data.items.map(i=>i.id)).size!==data.items.length||data.defaultId!==null&&!data.items.some(i=>i.id===data.defaultId))throw Error();
   for(const t of data.items){if(!validId(t.id)||typeof t.name!=='string'||!t.name.trim())throw Error();validate(t.rules)}return data;
  }catch{throw Error('模板库异常，已保留原件。请从备份恢复 '+file)}
 }
 function current(rev){const d=load();if(d.rev!==rev)throw Error('模板已变更，请刷新后重试');return d}
 function persist(d){d.rev++;atomic(file,d);return d}
 function save(rev,item,primary){
  const d=current(rev);validate(item.rules);
  if(!validId(item.id)||typeof item.name!=='string'||!item.name.trim())throw Error('请填写模板名');
  const index=d.items.findIndex(t=>t.id===item.id);d.items[index<0?d.items.length:index]=item;
  if(primary)d.defaultId=item.id;return persist(d);
 }
 function remove(rev,id){const d=current(rev);d.items=d.items.filter(t=>t.id!==id);if(d.defaultId===id)d.defaultId=null;return persist(d)}
 return {load,current,save,remove};
}
const active=rules=>new Map(rules.filter(r=>r.enabled!==false).map(r=>[r.id,r]));
const equal=(a,b)=>a?.group===b?.group&&a?.text.replace(/\r\n/g,'\n')===b?.text.replace(/\r\n/g,'\n');
function merge(base,local,remote){
 const [b,l,r]=[base,local,remote].map(active);
 return [...new Set([...b.keys(),...l.keys(),...r.keys()])].map(id=>{
  const old=b.get(id),mine=l.get(id),next=r.get(id);
  const changed=!equal(old,mine), conflict=changed&&!equal(old,next)&&!equal(mine,next);
  return {id,local:mine||null,remote:next||null,value:(changed?mine:next)||null,conflict};
 });
}
function child(parent,name){
 if(typeof name!=='string'||!name.trim()||/[<>:"/\\|?*\x00-\x1f]|[. ]$|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name))throw Error('请填写合法的文件夹名');
 const dir=path.join(parent,name);if(fs.lstatSync(dir,{throwIfNoEntry:false}))throw Error('目录已存在，请通过添加已有项目进入');return dir;
}
function baseline(profile,dir){
 const key=createHash('sha256').update(path.resolve(dir).toLowerCase()).digest('hex');
 const file=path.join(profile,'project-'+key+'.json');
 function load(){
  if(!fs.existsSync(file))return {token:null,source:null,base:[],rules:[]};
  try{const data=JSON.parse(fs.readFileSync(file,'utf8'));validate(data.base);validate(data.rules);if(!validId(data.token))throw Error();return data}
  catch{throw Error('项目基线损坏，请从备份恢复 '+file)}
 }
 function save(token,data){if(load().token!==token)throw Error('项目已变更，请刷新');atomic(file,{...data,token:randomUUID()})}
 function reset(){if(fs.existsSync(file))fs.renameSync(file,file+'.'+randomUUID()+'.bak')}
 return {load,save,reset};
}
module.exports={library,baseline,child,merge,validate,equal,initial};
