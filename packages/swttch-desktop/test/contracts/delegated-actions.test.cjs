const { test } = require("node:test");
const assert = require("node:assert/strict");
const { startProduct } = require("./product-fixture.cjs");
for (const engine of ["node", "rust"]) {
  test(`${engine}: package, tunnel and native settings actions preserve backend commands`, async t => {
    const app = await startProduct(t, engine); await app.bootstrap(); await app.login();
    for (const [path, method, body, kind] of [
      ["/desktop-api/settings-packages/session-mcp","POST",{},"INSTALL_SESSION_MCP"],
      ["/desktop-api/settings-packages/session-mcp","DELETE",{},"UNINSTALL_SESSION_MCP"],
      ["/desktop-api/settings-packages/extend-kit","POST",{},"INSTALL_CCB"],
      ["/desktop-api/settings-packages/extend-kit","DELETE",{},"UNINSTALL_CCB"],
      ["/desktop-api/tunnel","PUT",{enabled:true},"TUNNEL_START"],
      ["/desktop-api/tunnel","PUT",{enabled:false},"TUNNEL_STOP"],
      ["/desktop-api/tunnel/installation","POST",{},"INSTALL_CLOUDFLARED"],
      ["/desktop-api/tunnel/pairings","POST",{},"ISSUE_TUNNEL_PAIRING"],
      ["/desktop-api/tunnel/sleep-guard","PUT",{enabled:false},"SLEEP_GUARD_DISABLE"],
      ["/desktop-api/providers/claude-code/auto-update","PUT",{enabled:false},"SET_CLI_AUTO_UPDATE"],
      ["/desktop-api/providers/claude-code/nonessential-traffic","PUT",{disabled:true},"SET_NONESSENTIAL_TRAFFIC"],
    ]) {
      const before = app.commands.length;
      const result = await app.api(path,method,body);
      assert.equal(result.status,200,`${path}: ${JSON.stringify(result.body)}`);
      assert.ok(app.commands.slice(before).some(c=>c.type===kind),kind);
      assert.deepEqual(result.body.futureField,{nested:["preserved"]});
    }
    for(const [path,body] of [["/desktop-api/account-views",{path:"/switch-account"}],["/desktop-api/settings-views",{section:"privacy"}]]) {
      const result=await app.api(path,"POST",body);assert.equal(result.status,201);
      assert.ok(new URL(result.body.url,"http://localhost").searchParams.get("pair"));
      assert.ok(!result.body.url.includes("private-fixture-member-token"));
    }
  });
  test(`${engine}: email verification and password recovery retain validation and request semantics`, async t => {
    const app=await startProduct(t,engine);await app.bootstrap();
    const path="/desktop-api/member-accounts/email-auth",email="member@example.test";
    for(const action of ["resend","ensure-verification","reset"]) {
      const result=await app.api(path,"POST",{action,email});assert.equal(result.status,200);
      assert.equal(result.body.sent,action!=="ensure-verification");
    }
    const sent=app.centralRequests.filter(r=>r.path==="/api/auth/send-verification-email");
    assert.deepEqual(sent.map(r=>r.body.force),[true,false]);
    assert.equal((await app.api(path,"POST",{action:"verification-status",email,ticket:"invalid"})).status,400);
    const result=await app.api(path,"POST",{action:"verification-status",email,ticket:"a".repeat(64)});
    assert.equal(result.status,200);assert.equal(result.body.verification.verified,true);
    assert.equal((await app.api(path,"POST",{action:"verification-status",email:"other@example.test",ticket:"a".repeat(64)})).status,400);
    assert.ok(app.centralRequests.every(r=>r.headers.origin===new URL(r.headers.origin).origin));
  });
}
