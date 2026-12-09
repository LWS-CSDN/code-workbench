const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
test('Desktop diagnostic controls change actual request logging and severity without recording secrets',()=>{
 const {createDiagnostics}=require('../src/diagnostics.cjs'),lines=[],logger=createDiagnostics(line=>lines.push(JSON.parse(line)));
 function request(status){const req={method:'GET',url:'/desktop-api/projects/1/sessions?pair=secret',headers:{authorization:'secret'}},res=new EventEmitter();res.statusCode=status;logger.request(req,res);res.emit('finish');}
 request(200);assert.equal(lines.length,0);
 logger.configure({debugMode:true,logLevel:'debug'});request(200);assert.deepEqual(lines.map(l=>l.level),['debug','info']);assert.equal(lines.at(-1).path,'/desktop-api/projects/1/sessions');assert.doesNotMatch(JSON.stringify(lines),/secret|authorization/);
 lines.length=0;logger.configure({debugMode:true,logLevel:'warn'});request(200);assert.equal(lines.length,0);request(400);request(503);assert.deepEqual(lines.map(l=>l.level),['warn','error']);
 lines.length=0;logger.configure({debugMode:false,logLevel:'debug'});request(503);assert.equal(lines.length,0);
});
