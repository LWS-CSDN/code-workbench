const {test}=require("node:test");
const assert=require("node:assert/strict");
const {startProduct}=require("./product-fixture.cjs");
for(const engine of ["node","rust"])test(`${engine}: loading preferences write message counts instead of retired record counts`,async t=>{
 const app=await startProduct(t,engine);await app.bootstrap();await app.login();
 const path="/desktop-api/chat-settings";
 const result=await app.api(path,"PATCH",{key:"chatMessagesPerPage",value:20});
 assert.equal(result.status,200,JSON.stringify(result.body));
 assert.equal(result.body.settings.chatMessagesPerPage,20);
 assert.equal(result.body.settings.chatPageSize,undefined,"editing the new setting must not overwrite the legacy value");
 assert.ok(app.commands.some(c=>c.type==="SAVE_SETTINGS"&&c.payload.key==="chatMessagesPerPage"&&c.payload.value===20));
 assert.equal((await app.api(path,"PATCH",{key:"chatPageSizeMigrated",value:true})).status,400);
});
