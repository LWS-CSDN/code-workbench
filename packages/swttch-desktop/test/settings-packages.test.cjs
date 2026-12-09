const {test}=require('node:test');const assert=require('node:assert/strict');
test('settings packages delegate only allowlisted operations, retain raw replies and propagate failures',async()=>{
 const {createSettingsPackages}=require('../src/settings-packages.cjs');const calls=[];
 const service=createSettingsPackages(async(...args)=>{calls.push(args);return {status:'ok',packageName:'original',future:{kept:true}};});
 assert.deepEqual(await service.run('session-mcp','GET',true),{status:'ok',packageName:'original',future:{kept:true}});
 assert.deepEqual(calls[0],['GET_SESSION_MCP_INFO',{refresh:true},15000]);
 await service.run('session-mcp','POST');assert.equal(calls.at(-1)[0],'INSTALL_SESSION_MCP');assert.equal(calls.at(-1)[2],240000);
 await service.run('session-mcp','DELETE');assert.equal(calls.at(-1)[0],'UNINSTALL_SESSION_MCP');
 await service.run('extend-kit','POST');assert.equal(calls.at(-1)[0],'INSTALL_CCB');
 const count=calls.length;await assert.rejects(service.run('arbitrary-package','POST'),/package/i);assert.equal(calls.length,count);
 await assert.rejects(createSettingsPackages(async()=>({status:'error',error:'Original failure'})).run('session-mcp','POST'),/Original failure/);
});
