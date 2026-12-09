use crate::{
    api::{body, csrf, fail, method, reply, ApiError},
    service::{Client, Service},
};
use axum::{
    extract::Request,
    http::{header, Method, StatusCode},
    response::{IntoResponse, Response},
};
use std::sync::Arc;
pub async fn dispatch(
    service: Arc<Service>,
    req: Request,
    client: &Client,
    path: &str,
) -> Result<Response, ApiError> {
    method(&req, &["GET", "POST", "PATCH", "DELETE"])?;
    if req.method() != Method::GET {
        csrf(&req, client)?;
    }
    if path == "/desktop-api/terminals" {
        method(&req, &["POST"])?;
        let data = body(req, 8192).await?;
        let projects = service.store.projects().await?;
        let project = projects
            .iter()
            .find(|p| p["id"] == data["projectId"] && p["hiddenAt"] == 0)
            .ok_or_else(|| fail(404, "등록된 프로젝트를 선택해 주세요."))?;
        return Ok(reply(201, service.terminals.create(&client.csrf, project)?));
    }
    let segments = path.trim_start_matches('/').split('/').collect::<Vec<_>>();
    let id = segments.get(2).copied().unwrap_or("");
    let suffix = segments.get(3).copied().unwrap_or("");
    let terminal = service
        .terminals
        .get(id, &client.csrf)
        .ok_or_else(|| fail(404, "터미널을 찾을 수 없습니다."))?;
    if suffix == "events" && req.method() == Method::GET {
        let sequence = req
            .headers()
            .get("last-event-id")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse().ok())
            .unwrap_or(0);
        let (guard, mut events, replay) =
            service.terminals.subscribe(id, &client.csrf, sequence)?;
        let mut shutdown = service.shutdown.subscribe();
        let stream = async_stream::stream! {let _guard=guard;let mut sequence=sequence;for value in replay{sequence=value["sequence"].as_u64().unwrap_or(sequence);yield Ok::<_,std::convert::Infallible>(axum::response::sse::Event::default().id(sequence.to_string()).data(value.to_string()));}loop{match tokio::select!{_=shutdown.changed()=>break,result=events.recv()=>result}{Ok(value)=>{let current=value["sequence"].as_u64().unwrap_or(0);if current>sequence{sequence=current;yield Ok(axum::response::sse::Event::default().id(sequence.to_string()).data(value.to_string()));}},Err(tokio::sync::broadcast::error::RecvError::Lagged(_))=>continue,Err(_)=>break}}};
        let mut response = axum::response::Sse::new(stream)
            .keep_alive(
                axum::response::sse::KeepAlive::default()
                    .interval(std::time::Duration::from_secs(15)),
            )
            .into_response();
        response
            .headers_mut()
            .insert(header::CACHE_CONTROL, "no-cache".parse().unwrap());
        return Ok(response);
    }
    if suffix == "input" && req.method() == Method::POST {
        let data = body(req, 8192).await?;
        service.terminals.input(id, &client.csrf, &data["data"])?;
        return Ok(StatusCode::NO_CONTENT.into_response());
    }
    if !suffix.is_empty() {
        return Err(fail(405, "Method not allowed"));
    }
    match *req.method() {
        Method::GET => Ok(reply(200, terminal)),
        Method::PATCH => {
            let data = body(req, 8192).await?;
            service
                .terminals
                .resize(id, &client.csrf, &data["cols"], &data["rows"])?;
            Ok(StatusCode::NO_CONTENT.into_response())
        }
        Method::DELETE => {
            service.terminals.remove(id, &client.csrf)?;
            Ok(StatusCode::NO_CONTENT.into_response())
        }
        _ => Err(fail(405, "Method not allowed")),
    }
}
