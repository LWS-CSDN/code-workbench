const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');const { join } = require('node:path');const { createHash } = require('node:crypto');
const { standaloneNode } = require('../../scripts/prepare-tauri-runtime.cjs');
for (const [platform,distribution,arch,extension,binary] of [
 ['win32','win','x64','.zip','node.exe'],['darwin','darwin','arm64','.tar.gz','bin/node'],['linux','linux','x64','.tar.gz','bin/node'],
]) test(`standalone runtime downloads the official ${distribution} archive for ${platform}`,async t=>{
 const cacheRoot=mkdtempSync(join(tmpdir(),'swttch-node-download-'));t.after(()=>rmSync(cacheRoot,{recursive:true,force:true}));
 const name=`node-v24.3.0-${distribution}-${arch}`, archive=name+extension;
 const bytes=Buffer.from('verified official archive fixture'),digest=createHash('sha256').update(bytes).digest('hex');
 const requested=[];const fetcher=async url=>{requested.push(url);return new Response(url.endsWith('SHASUMS256.txt')?`${digest}  ${archive}\n`:bytes);};
 const result=await standaloneNode({version:'v24.3.0',platform,arch,cacheRoot,fetcher,extractArchive:({destination})=>{
   const file=join(destination,name,binary);mkdirSync(require('node:path').dirname(file),{recursive:true});writeFileSync(file,'standalone Node');
 }});
 assert.equal(result,join(cacheRoot,name,binary));assert.equal(readFileSync(result,'utf8'),'standalone Node');
 assert.deepEqual(requested,[`https://nodejs.org/dist/v24.3.0/SHASUMS256.txt`,`https://nodejs.org/dist/v24.3.0/${archive}`]);
});
test('a corrupt standalone archive is rejected before extraction',async t=>{
 const cacheRoot=mkdtempSync(join(tmpdir(),'swttch-node-corrupt-'));t.after(()=>rmSync(cacheRoot,{recursive:true,force:true}));
 let extracted=false;
 await assert.rejects(()=>standaloneNode({version:'v24.3.0',platform:'win32',arch:'x64',cacheRoot,
 fetcher:async url=>new Response(url.endsWith('SHASUMS256.txt')?`${'0'.repeat(64)}  node-v24.3.0-win-x64.zip\n`:'corrupt'),
 extractArchive:()=>{extracted=true;},
 }),/checksum mismatch/);
 assert.equal(extracted,false);
});
