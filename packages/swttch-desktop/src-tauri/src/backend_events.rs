use crate::{entities::session, service::Service, session_sync};
use futures_util::{SinkExt, StreamExt};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{json, Value};
use std::{sync::Arc, time::Duration};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{client::IntoClientRequest, Message},
};
async fn discover_missing(service: &Arc<Service>, missing: &[String]) -> anyhow::Result<()> {
    for project in service.store.projects().await? {
        let mut offset = 0;
        loop {
            let page=service.backend.rpc("GET_SESSIONS",json!({"workingDir":project["path"],"includeNested":false,"offset":offset,"limit":30}),15000).await?;
            let rows = page["sessions"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .filter(|r| {
                    r["sessionId"]
                        .as_str()
                        .is_some_and(|uid| missing.iter().any(|s| s == uid))
                })
                .collect::<Vec<_>>();
            session_sync::discover(service, &rows).await?;
            let next = page["nextOffset"].as_i64().unwrap_or(0);
            if page["hasMore"] != true || next <= offset {
                break;
            }
            offset = next;
        }
    }
    Ok(())
}
pub async fn receive(
    service: &Arc<Service>,
    message: &Value,
    activity_id: &str,
) -> anyhow::Result<()> {
    let kind = message["type"].as_str().unwrap_or("");
    let payload = &message["payload"];
    if kind == "SESSION_ACTIVITY_CHANGED" || (kind == "ACK" && payload["requestId"] == activity_id)
    {
        let mut missing = vec![];
        for uid in payload["open"].as_array().cloned().unwrap_or_default() {
            if let Some(uid) = uid.as_str() {
                if session_sync::find(&service.store, uid).await?.is_none() {
                    missing.push(uid.to_owned());
                }
            }
        }
        session_sync::activity(service, payload).await?;
        if !missing.is_empty() {
            discover_missing(service, &missing).await?;
            session_sync::activity(service, payload).await?;
        }
    } else if ["TUNNEL_STATUS", "CLOUDFLARED_INSTALL_STATUS"].contains(&kind) {
        let mut state = service.settings.tunnel.lock().await;
        state["event"] = payload.clone();
        state["operation"] = Value::Null;
        drop(state);
        if kind == "CLOUDFLARED_INSTALL_STATUS" && payload["status"] == "installed" {
            let _ = service
                .backend
                .rpc(
                    "TUNNEL_START",
                    json!({"port":service.backend.target_port}),
                    15000,
                )
                .await;
        }
        service.broadcast();
    } else if kind == "ACCOUNTS_CHANGED" {
        service.usage.invalidate().await;
        service.revisions.lock().await[2] += 1;
        service.broadcast();
    } else if [
        "SESSIONS_UPDATED",
        "SETTINGS_CHANGED",
        "CLAUDE_SETTINGS_CHANGED",
    ]
    .contains(&kind)
    {
        if let Some(uid) = payload["session"]["sessionId"].as_str() {
            if payload["action"] == "delete" {
                session::Entity::delete_many()
                    .filter(session::Column::Uid.eq(uid))
                    .exec(&service.store.db)
                    .await?;
            } else if session_sync::find(&service.store, uid).await?.is_some() {
                let _ = session_sync::sync(service, uid).await;
            } else {
                discover_missing(service, &[uid.into()]).await?;
            }
        }
        service.revisions.lock().await[0] += 1;
        service.broadcast();
    }
    Ok(())
}
pub async fn subscribe(service: Arc<Service>) {
    let mut shutdown = service.shutdown.subscribe();
    loop {
        if *shutdown.borrow() {
            break;
        }
        let mut request = match format!(
            "ws://127.0.0.1:{}/ws?env=BROWSER",
            service.backend.target_port
        )
        .into_client_request()
        {
            Ok(req) => req,
            Err(_) => break,
        };
        request.headers_mut().insert(
            "sec-websocket-protocol",
            format!("ccg-auth, {}", service.backend.token)
                .parse()
                .unwrap(),
        );
        let connection =
            tokio::select! {_=shutdown.changed()=>break,result=connect_async(request)=>result};
        if let Ok((mut socket, _)) = connection {
            service.backend.connected(true).await;
            service.broadcast();
            let id = uuid::Uuid::new_v4().to_string();
            let _ = socket
                .send(Message::Text(
                    json!({"type":"GET_SESSION_ACTIVITY","payload":{},"requestId":id})
                        .to_string()
                        .into(),
                ))
                .await;
            loop {
                let packet = tokio::select! {_=shutdown.changed()=>{let _=socket.close(None).await;return;},packet=socket.next()=>packet};
                match packet {
                    Some(Ok(Message::Text(text))) => {
                        if let Ok(message) = serde_json::from_str::<Value>(&text) {
                            let _ = receive(&service, &message, &id).await;
                        }
                    }
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                    _ => {}
                }
            }
            service.backend.connected(false).await;
            service.broadcast();
        }
        tokio::select! {_=shutdown.changed()=>break,_=tokio::time::sleep(Duration::from_secs(1))=>{}}
    }
}
