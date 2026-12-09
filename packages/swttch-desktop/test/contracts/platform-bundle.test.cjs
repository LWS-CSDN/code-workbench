const {test}=require("node:test");const assert=require("node:assert/strict");
for(const [platform,format]of [["darwin","app"],["linux","deb"],["win32","nsis"]])test(`native bundling chooses ${format} on ${platform}`,()=>{
 const {launchBundler}=require("../../scripts/bundle-tauri.cjs");const child={pid:123};
 const result=launchBundler({platform,args:["--verbose"],spawnProcess:(exe,args,options)=>{assert.equal(exe,process.execPath);assert.ok(args[0].endsWith("tauri.js"));assert.deepEqual(args.slice(1),["build","--debug","--bundles",format,"--verbose"]);assert.equal(options.stdio,"inherit");return child;}});assert.equal(result,child);
});
test("unknown platforms fail before running a bundle command",()=>{const{launchBundler}=require("../../scripts/bundle-tauri.cjs");assert.throws(()=>launchBundler({platform:"unknown",spawnProcess:()=>assert.fail("unsupported launch")}),/Unsupported/);});
test('production packaging omits the debug flag',()=>{
 const {launchBundler}=require('../../scripts/bundle-tauri.cjs');
 launchBundler({platform:'darwin',args:['--release'],spawnProcess:(_exe,args)=>{assert.deepEqual(args.slice(1),['build','--bundles','app']);return {};}});
});
