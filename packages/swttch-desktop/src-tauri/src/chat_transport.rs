use crate::service::Service;
use futures_util::{SinkExt, StreamExt};
use hyper::upgrade::Upgraded;
use hyper_util::rt::TokioIo;
use serde_json::{json, Value};
use std::sync::Arc;
use tokio_tungstenite::{
    tungstenite::{protocol::Role, Message},
    WebSocketStream,
};

pub async fn relay(down: Upgraded, up: Upgraded, service: Arc<Service>) {
    let mut down = WebSocketStream::from_raw_socket(TokioIo::new(down), Role::Server, None).await;
    let mut up = WebSocketStream::from_raw_socket(TokioIo::new(up), Role::Client, None).await;
    let mut shutdown = service.shutdown.subscribe();
    let mut picks = tokio::task::JoinSet::<Value>::new();
    loop {
        tokio::select! {
            _=shutdown.changed()=>break,
            result=picks.join_next(),if !picks.is_empty()=>{
                if let Some(Ok(reply))=result{if down.send(Message::Text(reply.to_string().into())).await.is_err(){break;}}
            },
            packet=down.next()=>{
                let Some(Ok(message))=packet else{break};
                if let Message::Text(text)=&message{
                    if let Ok(request)=serde_json::from_str::<Value>(text){
                        let mode=request["payload"]["mode"].as_str().unwrap_or("files");
                        if request["type"]=="PICK_FILES"&&matches!(mode,"files"|"folders")&&request["requestId"].is_string(){
                            let request_id=request["requestId"].clone();
                            if picks.is_empty(){
                                let service=service.clone();let mode=mode.to_owned();let multiple=request["payload"]["multiple"].as_bool().unwrap_or(true);
                                picks.spawn(async move{
                                    let _guard=service.folder_dialog.lock().await;
                                    if !service.members.read().await.is_ok_and(|value| !value["activeAccountId"].is_null()) {
                                        return json!({"type":"ACK","payload":{"requestId":request_id,"status":"error","error":"Sign in to your Swttch account."}});
                                    }
                                    let payload=match crate::native::pick_files(&mode,multiple).await{
                                        Ok(paths)=>json!({"requestId":request_id,"paths":paths}),
                                        Err(error)=>json!({"requestId":request_id,"status":"error","error":error.to_string()}),
                                    };json!({"type":"ACK","payload":payload})
                                });
                            }else if down.send(Message::Text(json!({"type":"ACK","payload":{"requestId":request_id,"status":"error","error":"A file picker is already open."}}).to_string().into())).await.is_err(){break;}
                            continue;
                        }
                    }
                }
                let closing=matches!(message,Message::Close(_));if up.send(message).await.is_err()||closing{break;}
            },
            packet=up.next()=>{
                let Some(Ok(message))=packet else{break};let closing=matches!(message,Message::Close(_));
                if down.send(message).await.is_err()||closing{break;}
            },
        }
    }
    picks.abort_all();
    let _ = down.close(None).await;
    let _ = up.close(None).await;
}
