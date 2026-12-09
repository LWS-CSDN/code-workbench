use crate::{
    api::{client, reply},
    service::Service,
};
use axum::{
    body::Body,
    extract::Request,
    http::{header, StatusCode},
    response::{IntoResponse, Response},
};
use hyper_util::{
    client::legacy::{connect::HttpConnector, Client},
    rt::{TokioExecutor, TokioIo},
};
use std::sync::Arc;

pub async fn proxy(service: Arc<Service>, mut req: Request, port: u16) -> Response {
    let upgrade = req
        .headers()
        .get(header::UPGRADE)
        .is_some_and(|h| h.as_bytes().eq_ignore_ascii_case(b"websocket"));
    let path = req.uri().path().to_owned();
    if upgrade && !["/ws", "/logs", "/rpc"].contains(&path.as_str()) {
        return StatusCode::NOT_FOUND.into_response();
    }
    if upgrade && !service.backend.status().await.0 {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    let authenticated = client(&service, req.headers(), port).await.is_some();
    let member = if authenticated {
        match service.members.read().await {
            Ok(value) => !value["activeAccountId"].is_null(),
            Err(_) => {
                return reply(
                    503,
                    serde_json::json!({"error":"Member status unavailable"}),
                )
            }
        }
    } else {
        false
    };
    if !authenticated || !member {
        return reply(
            401,
            serde_json::json!({"error":"Sign in to your Swttch account."}),
        );
    }
    if !service.backend.status().await.0 {
        return reply(503, serde_json::json!({"error":"Backend unavailable"}));
    }
    let downstream = if upgrade {
        Some(hyper::upgrade::on(&mut req))
    } else {
        None
    };
    let host = format!("127.0.0.1:{}", service.backend.target_port);
    let uri = match format!(
        "http://{host}{}",
        req.uri()
            .path_and_query()
            .map(|p| p.as_str())
            .unwrap_or("/")
    )
    .parse()
    {
        Ok(uri) => uri,
        Err(_) => return StatusCode::BAD_REQUEST.into_response(),
    };
    *req.uri_mut() = uri;
    req.headers_mut()
        .insert(header::HOST, host.parse().unwrap());
    req.headers_mut().remove(header::COOKIE);
    if upgrade {
        if path == "/ws" {
            req.headers_mut().remove(header::SEC_WEBSOCKET_EXTENSIONS);
        }
        req.headers_mut()
            .insert("x-ccg-token", service.backend.token.parse().unwrap());
        req.headers_mut().insert(
            "x-swttch-member-authority",
            format!("http://127.0.0.1:{port}/desktop-api/internal/member-entitlement")
                .parse()
                .unwrap(),
        );
    }
    let client: Client<HttpConnector, Body> = Client::builder(TokioExecutor::new()).build_http();
    let mut response = match client.request(req).await {
        Ok(response) => response,
        Err(_) => return reply(502, serde_json::json!({"error":"Backend disconnected"})),
    };
    if upgrade && response.status() == StatusCode::SWITCHING_PROTOCOLS {
        let upstream = hyper::upgrade::on(&mut response);
        let mut shutdown = service.shutdown.subscribe();
        let relay_service = service.clone();
        tokio::spawn(async move {
            if let (Some(Ok(down)), Ok(up)) = (
                match downstream {
                    Some(future) => Some(future.await),
                    None => None,
                },
                upstream.await,
            ) {
                if path == "/ws" {
                    crate::chat_transport::relay(down, up, relay_service).await;
                } else {
                    let mut down = TokioIo::new(down);
                    let mut up = TokioIo::new(up);
                    tokio::select! {_=shutdown.changed()=>{},_=tokio::io::copy_bidirectional(&mut down,&mut up)=>{}}
                }
            }
        });
    }
    let (parts, body) = response.into_parts();
    let mut chunks = Body::new(body).into_data_stream();
    let mut shutdown = service.shutdown.subscribe();
    let stream = async_stream::stream! {
        loop {if *shutdown.borrow(){break;}
            let chunk=tokio::select!{_=shutdown.changed()=>break,chunk=futures_util::StreamExt::next(&mut chunks)=>chunk};
            match chunk{Some(chunk)=>yield chunk,None=>break}
        }
    };
    Response::from_parts(parts, Body::from_stream(stream))
}
