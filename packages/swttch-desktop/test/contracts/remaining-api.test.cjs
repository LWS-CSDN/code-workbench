const {test}=require("node:test");
const assert=require("node:assert/strict");
const {mkdirSync,writeFileSync}=require("node:fs");
const {join}=require("node:path");
const {startProduct}=require("./product-fixture.cjs");
const {getControlToken}=require("../../src/launcher-auth.cjs");
for(const engine of ["node","rust"])test(`${engine}: remaining authenticated actions retain original scope and reply fields`,async t=>{
 const app=await startProduct(t,engine,{provider:true});await app.bootstrap();await app.login();
 const create=async path=>(await app.api("/desktop-api/projects","POST",{path})).body;
 const parent=await create(app.project);const nested=join(app.project,"child");mkdirSync(nested);const child=await create(nested);
 assert.equal(child.projectId,parent.id);
 assert.equal((await app.api(`/desktop-api/projects/${parent.id}`,"PATCH",{projectId:child.id})).status,400,"cycles are rejected");
 const scope=await app.api(`/desktop-api/projects/${parent.id}/session-scope`,"PATCH",{includeNestedSessions:true});assert.equal(scope.status,200);assert.equal(scope.body.includeNestedSessions,true);assert.equal(scope.body.projects[0].id,child.id);
 assert.equal((await app.api("/desktop-api/project-order","PUT",{projectIds:[child.id,parent.id],projectId:child.id,favorite:false})).status,200);
 const ordered=(await app.api("/desktop-api/projects")).body.projects;assert.ok(ordered.find(p=>p.id===child.id).sortOrder<ordered.find(p=>p.id===parent.id).sortOrder);
 const stale=await app.api("/desktop-api/project-order","PUT",{projectIds:[parent.id],projectId:parent.id,favorite:false});assert.equal(stale.status,400);
 for(const [suffix,body,kind] of [["settings",{key:"language",value:"korean"},"SAVE_CLAUDE_SETTINGS"],["config-directory",{value:"/fixture/config"},"SAVE_CLAUDE_CONFIG_DIR"]]){
  const result=await app.api(`/desktop-api/providers/claude-code/${suffix}?scope=project&projectId=${child.id}`,"PATCH",body);assert.equal(result.status,200);
  const command=app.commands.filter(c=>c.type===kind).at(-1);assert.equal(command.payload.workingDir,nested);assert.equal(command.payload.scope,"project");assert.equal(command.payload.value,body.value);
 }
 const prepared=await app.api("/desktop-api/chat-settings/session-import-preparations","POST",{projectId:child.id});assert.equal(prepared.status,200,JSON.stringify(prepared.body));assert.deepEqual(prepared.body.updated,["fixture-session"]);assert.deepEqual(prepared.body.futureField,{nested:["preserved"]});
 assert.equal(app.commands.filter(c=>c.type==="UPDATE_SESSIONS_ENTRYPOINT").at(-1).payload.workingDir,nested);
 assert.equal((await app.api("/desktop-api/chat-settings/session-import-preparations","POST",{projectId:99999})).status,404);
 assert.equal((await app.api("/desktop-api/chat-settings/sound-previews","POST",{soundId:"fixture",volumeStep:5})).status,200);assert.ok(app.commands.some(c=>c.type==="PLAY_SYSTEM_SOUND"&&c.payload.volumeStep===5));
 const authority=await app.raw("/desktop-api/internal/member-entitlement",{headers:{"x-ccg-token":getControlToken(join(app.home,"plugin"))}});assert.equal(authority.status,200);assert.equal((await authority.json()).plan,"free");
 const id="acc-33333333-3333-4333-8333-333333333333";const dir=join(app.home,"plugin/accounts");mkdirSync(dir,{recursive:true});writeFileSync(join(dir,id+".json"),JSON.stringify({credentials:JSON.stringify({claudeAiOauth:{accessToken:"provider-fixture-token",expiresAt:Date.now()+3600000}})}));
 app.setAccounts([{id,emailAddress:"usage@example.test",active:false,future:{kept:true}}]);
 assert.equal((await app.api("/desktop-api/active-account","PUT",{id})).status,200);assert.ok(app.commands.some(c=>c.type==="SWITCH_ACCOUNT"&&c.payload.id===id));
 const usage=await app.api("/desktop-api/account-usage-refreshes","POST",{accountId:id});assert.equal(usage.status,200);assert.deepEqual(usage.body.accounts[0].future,{kept:true});assert.equal(usage.body.accounts[0].usage.five_hour.utilization,12);
 assert.equal((await app.api("/desktop-api/account-usage-refreshes","POST",{accountId:"missing"})).status,400);
 assert.equal((await app.api("/desktop-api/active-sessions")).status,200);
 const restart=await app.api("/desktop-api/backend-restarts","POST",{});assert.equal(restart.status,200);
});
