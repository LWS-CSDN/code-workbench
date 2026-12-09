// Match the retained reference executable's explicit exit after graceful host stop.
let host, store;
process.on('message', async message => {
 try {
  if(message.stop) { await host.stop();store.close();process.exit(0); }
  const {home,config,token,backendPort,memberURL}=message;
  store=require('../../src/store.cjs').openStore(home);
  host=await require('../../src/host.cjs').startHost({port:0,home,
   backend:new (require('../../src/backend.cjs').Backend)({runtime:require('node:path').resolve(__dirname,'../../../../backend/dist'),home:config,token,port:backendPort}),
   memberAuth:require('../../src/member-auth.cjs').createMemberAuth({home,accounts:store.memberAccounts,baseURL:memberURL,pluginHome:config}),
   subscribe:(backend,callback)=>require('../../src/backend-events.cjs').subscribeBackend(backend,callback),
  });
  process.send({base:`http://127.0.0.1:${host.port}`});
 } catch(error){console.error(error);process.exit(1);}
});
