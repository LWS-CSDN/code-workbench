const{test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const{join,toNamespacedPath}=require('node:path');const{tmpdir}=require('node:os');const{createServer}=require('node:net');const{once}=require('node:events');const{startCandidate,stopCandidate}=require('./host-fixture.cjs');
test('Rust starts Node from the canonical Windows resource path supplied by Tauri', {timeout:15000}, async t=>{
 const home=fs.mkdtempSync(join(tmpdir(),'swttch-resource-path-'));let child;t.after(async()=>{await stopCandidate(child);fs.rmSync(home,{recursive:true,force:true,maxRetries:20,retryDelay:100});});
 const runtime=join(home,'한글 runtime & space');fs.mkdirSync(join(runtime,'webview'),{recursive:true});fs.writeFileSync(join(runtime,'webview/index.html'),'<html></html>');
 fs.writeFileSync(join(runtime,'backend.mjs'),`import{createServer}from'node:http';const server=createServer((req,res)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(req.url==='/version'?{version:'resource-path-fixture'}:req.url==='/internal/status'?{connections:{},sessions:{total:0}}:{code:'fixture'}));});server.listen(Number(process.env.PORT),'127.0.0.1',()=>console.log('PORT:'+server.address().port));`);
 const reserve=createServer().listen(0,'127.0.0.1');await once(reserve,'listening');const port=reserve.address().port;await new Promise(r=>reserve.close(r));
 await startCandidate(t,{home,onSpawn:c=>{child=c;},env:{SWTTCH_RUNTIME_DIR:toNamespacedPath(runtime),SWTTCH_NODE_EXECUTABLE:toNamespacedPath(process.execPath),SWTTCH_BACKEND_PORT:String(port)}});
 const deadline=Date.now()+6000;let version;
 while(Date.now()<deadline){try{const response=await fetch('http://127.0.0.1:'+port+'/version',{signal:AbortSignal.timeout(500)});version=(await response.json()).version;if(version)break;}catch{}await new Promise(r=>setTimeout(r,50));}
 assert.equal(version,'resource-path-fixture',fs.existsSync(join(home,'desktop-backend.log'))?fs.readFileSync(join(home,'desktop-backend.log'),'utf8'):'Bundled Node did not start');
});
