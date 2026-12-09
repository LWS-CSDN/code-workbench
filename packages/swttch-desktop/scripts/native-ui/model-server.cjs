const http=require('node:http');const fs=require('node:fs');const path=require('node:path');
function createModelServer(home,evidence){let calls=0;return http.createServer(async(req,res)=>{let text='';for await(const chunk of req)text+=chunk;let request={};try{request=JSON.parse(text||'{}');}catch{}
 fs.appendFileSync(path.join(evidence,'model-requests.jsonl'),JSON.stringify({path:req.url,body:request})+'\n');
 if(req.url.includes('count_tokens')){res.setHeader('content-type','application/json');return res.end('{"input_tokens":10}');}
 if(!req.url.includes('messages')){res.setHeader('content-type','application/json');return res.end(JSON.stringify({data:[],has_more:false}));}
 calls++;const serialized=JSON.stringify(request.messages||[]),tool=serialized.includes('NATIVE_TOOL_TEST')&&!serialized.includes('tool_result');
 const block=tool?{type:'tool_use',id:'tool_native_'+calls,name:'Write',input:{file_path:path.join(home,'한글 project & space','native-tool.txt'),content:'native verified\n'}}:{type:'text',text:'NATIVE_FULL_FLOW_OK'};
 const message={id:'msg_native_'+calls,type:'message',role:'assistant',model:request.model||'claude-sonnet-4-6',content:[block],stop_reason:tool?'tool_use':'end_turn',stop_sequence:null,usage:{input_tokens:10,output_tokens:10}};
 if(!request.stream){res.setHeader('content-type','application/json');return res.end(JSON.stringify(message));}
 res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});const send=(type,payload)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...payload})+'\n\n');
 send('message_start',{message:{...message,content:[],stop_reason:null,usage:{input_tokens:10,output_tokens:0}}});
 send('content_block_start',{index:0,content_block:block.type==='text'?{type:'text',text:''}:{...block,input:{}}});
 send('content_block_delta',{index:0,delta:block.type==='text'?{type:'text_delta',text:block.text}:{type:'input_json_delta',partial_json:JSON.stringify(block.input)}});
 send('content_block_stop',{index:0});send('message_delta',{delta:{stop_reason:message.stop_reason,stop_sequence:null},usage:{output_tokens:10}});send('message_stop',{});res.end();
 });}
module.exports={createModelServer};
