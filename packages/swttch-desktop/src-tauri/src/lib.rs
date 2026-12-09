pub mod api;
pub mod backend;
pub mod backend_events;
pub mod chat_transport;
pub mod diagnostics;
pub mod entities;
pub mod member_auth;
pub mod migrations;
pub mod native;
pub mod native_drop;
pub mod project_import;
pub mod provider_usage;
pub mod proxy;
pub mod restoration;
pub mod runtime_update;
pub mod service;
pub mod session_api;
pub mod session_rename;
pub mod session_sync;
pub mod settings_api;
pub mod source_parser;
pub mod store;
pub mod terminal;
pub mod terminal_api;
pub mod usage_api;
pub mod util;
pub mod workspace_record;
use axum::{
    body::Body,
    extract::{Request, State},
    http::{header, Method, StatusCode},
    response::{IntoResponse, Response},
    Json, Router,
};
use std::sync::Arc;
use tokio::net::TcpListener;
#[derive(rust_embed::RustEmbed)]
#[folder = "../renderer/dist/"]
struct RendererAssets;

struct Host {
    port: u16,
    service: Arc<service::Service>,
    dev_origin: Option<String>,
}

pub async fn bind(
    default_port: u16,
) -> Result<(TcpListener, Router, Arc<service::Service>), Box<dyn std::error::Error>> {
    let port: u16 = std::env::var("SWTTCH_PORT")
        .unwrap_or_else(|_| default_port.to_string())
        .parse()?;
    let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port)).await?;
    let service = service::Service::open()
        .await
        .map_err(|e| std::io::Error::other(e.to_string()))?;
    service.start().await;
    let host = Arc::new(Host {
        port: listener.local_addr()?.port(),
        service: service.clone(),
        dev_origin: std::env::var("SWTTCH_DEV_ORIGIN").ok().filter(|value| {
            url::Url::parse(value).is_ok_and(|url| {
                url.scheme() == "http"
                    && matches!(url.host_str(), Some("127.0.0.1" | "localhost"))
                    && url.port().is_some()
                    && url.origin().ascii_serialization() == *value
            })
        }),
    });
    Ok((
        listener,
        Router::new().fallback(handle).with_state(host),
        service,
    ))
}

fn json(status: StatusCode, error: &str) -> Response {
    (
        status,
        [(header::CACHE_CONTROL, "no-store")],
        Json(serde_json::json!({ "error": error })),
    )
        .into_response()
}

fn allowed(host: &Host, req: &Request) -> bool {
    let expected = [
        format!("127.0.0.1:{}", host.port),
        format!("localhost:{}", host.port),
    ];
    let headers = req.headers();
    if !expected.iter().any(|value| {
        headers
            .get(header::HOST)
            .is_some_and(|h| h == value.as_str())
    }) {
        return false;
    }
    if headers
        .get("sec-fetch-site")
        .is_some_and(|h| h == "cross-site")
    {
        return false;
    }
    if let Some(origin) = headers.get(header::ORIGIN) {
        return expected
            .iter()
            .any(|host| origin == format!("http://{host}").as_str())
            || host
                .dev_origin
                .as_ref()
                .is_some_and(|value| origin == value.as_str());
    }
    true
}

async fn handle(State(host): State<Arc<Host>>, req: Request) -> Response {
    let path = req.uri().path();
    let shell_settings = (path == "/settings" || path.starts_with("/settings/"))
        && !url::form_urlencoded::parse(req.uri().query().unwrap_or("").as_bytes())
            .any(|(key, _)| matches!(key.as_ref(), "is_desktop" | "workingDir" | "pair"));
    let shell = shell_settings
        || matches!(path, "/" | "/index.html" | "/projects")
        || path.starts_with("/projects/");
    let static_path = ["/src/", "/@", "/node_modules/", "/desktop-assets/"]
        .iter()
        .any(|prefix| path.starts_with(prefix));
    if path.starts_with("/desktop-api/") || (!shell && !static_path) {
        if !allowed(&host, &req) {
            return json(StatusCode::FORBIDDEN, "Forbidden origin");
        }
        if path.starts_with("/desktop-api/") {
            let path = path.to_owned();
            let method = req.method().as_str().to_owned();
            let started = host.service.diagnostics.start(&method, &path);
            let response = match api::dispatch(host.service.clone(), req, host.port).await {
                Ok(response) => response,
                Err(error) => error.into_response(),
            };
            host.service
                .diagnostics
                .finish(started, &method, &path, response.status().as_u16());
            return response;
        }
        return proxy::proxy(host.service.clone(), req, host.port).await;
    }
    if req.method() != Method::GET && req.method() != Method::HEAD {
        return StatusCode::NOT_FOUND.into_response();
    }
    let relative = if shell {
        "index.html".to_owned()
    } else {
        match percent_encoding::percent_decode_str(path).decode_utf8() {
            Ok(path) => path.trim_start_matches('/').to_owned(),
            Err(_) => return StatusCode::NOT_FOUND.into_response(),
        }
    };
    let asset = match RendererAssets::get(&relative) {
        Some(asset) => asset,
        None => return StatusCode::NOT_FOUND.into_response(),
    };
    let data = asset.data.into_owned();
    let content_type = mime_guess::from_path(&relative)
        .first_or_octet_stream()
        .to_string();
    let body = if req.method() == Method::HEAD {
        Body::empty()
    } else {
        Body::from(data)
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CACHE_CONTROL, "no-cache")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(body)
        .expect("Static headers are valid")
}

pub async fn shutdown_signal() {
    #[cfg(unix)]
    {
        let mut terminate =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
                .expect("Install SIGTERM handler");
        tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = terminate.recv() => {} }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}
