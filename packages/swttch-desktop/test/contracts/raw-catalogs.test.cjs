const {test}=require("node:test");const assert=require("node:assert/strict");const {startProduct}=require("./product-fixture.cjs");
for(const engine of ["node","rust"])test(`${engine}: native catalogs preserve successful payloads without a synthetic status field`,async t=>{
 const app=await startProduct(t,engine,{rawCatalogs:true});await app.bootstrap();await app.login();
 for(const kind of ["editors","terminals"]){const result=await app.api("/desktop-api/chat-settings/catalog?kind="+kind);assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.status,undefined);assert.deepEqual(result.body[kind],[{name:"Fixture application",future:true}]);assert.deepEqual(result.body.futureField,{nested:["preserved"]});}
});
