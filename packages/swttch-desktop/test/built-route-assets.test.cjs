const {test}=require('node:test');
const assert=require('node:assert/strict');
const {join}=require('node:path');

test('production settings and project deep links resolve every entry asset from the origin',async()=>{
  const {build}=await import('vite');
  const result=await build({configFile:join(__dirname,'../renderer/vite.config.mjs'),logLevel:'silent',build:{write:false}});
  const files=new Set(result.output.map(file=>file.fileName));
  const html=String(result.output.find(file=>file.fileName==='index.html').source);
  const urls=[...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(match=>match[1]);
  assert.ok(urls.length>=2);
  for(const route of ['/','/settings/appearance','/settings/agent?topic=privacy','/settings/providers/claude-code','/projects/1']){
    for(const url of urls){
      const asset=new URL(url,'http://127.0.0.1:3030'+route);
      assert.ok(files.has(asset.pathname.slice(1)),route+' must load '+asset.pathname);
    }
  }
});
