// Global package lifecycle remains owned by the original runtime.
const packages={
 'session-mcp':{GET:'GET_SESSION_MCP_INFO',POST:'INSTALL_SESSION_MCP',DELETE:'UNINSTALL_SESSION_MCP'},
 'extend-kit':{GET:'GET_EXTEND_KIT_INFO',POST:'INSTALL_CCB',DELETE:'UNINSTALL_CCB'},
};
function createSettingsPackages(request){
 return {async run(kind,method,refresh=false){
  const type=Object.hasOwn(packages,kind)&&packages[kind][method];
  if(!type)throw Object.assign(new Error('Invalid settings package operation.'),{status:400});
  const result=await request(type,method==='GET'?{refresh}: {},method==='GET'?15000:240000);
  if(result.status!=='ok')throw new Error(result.error||'Package operation failed.');
  return result;
 }};
}
module.exports={createSettingsPackages};
