use crate::{
    entities::workspace,
    service::{Client, Service},
    util,
};
use anyhow::Context;
use axum::{
    body::to_bytes,
    extract::Request,
    http::{header, Method, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use sea_orm::{ActiveModelTrait, ActiveValue::Set, EntityTrait};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::Arc};

pub struct ApiError {
    status: u16,
    message: String,
    allow: Option<String>,
}
impl ApiError {
    pub fn new(status: u16, message: String) -> Self {
        Self {
            status,
            message,
            allow: None,
        }
    }
}
impl From<anyhow::Error> for ApiError {
    fn from(e: anyhow::Error) -> Self {
        Self::new(400, e.to_string())
    }
}
impl From<sea_orm::DbErr> for ApiError {
    fn from(e: sea_orm::DbErr) -> Self {
        Self::new(400, e.to_string())
    }
}
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        {
            let mut response = reply(self.status, json!({"error":self.message}));
            if let Some(allow) = self.allow {
                response
                    .headers_mut()
                    .insert(header::ALLOW, allow.parse().expect("Static HTTP methods"));
            }
            response
        }
    }
}
pub fn reply(status: u16, value: Value) -> Response {
    (
        StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
        [(header::CACHE_CONTROL, "no-store")],
        Json(value),
    )
        .into_response()
}
pub(crate) fn fail(status: u16, message: &str) -> ApiError {
    ApiError::new(status, message.into())
}
pub(crate) fn method(req: &Request, allowed: &[&str]) -> Result<(), ApiError> {
    if allowed.contains(&req.method().as_str()) {
        Ok(())
    } else {
        Err(ApiError {
            status: 405,
            message: "Method not allowed".into(),
            allow: Some(allowed.join(", ")),
        })
    }
}
pub(crate) async fn body(req: Request, limit: usize) -> Result<Value, ApiError> {
    let bytes = to_bytes(req.into_body(), limit)
        .await
        .map_err(|_| fail(400, "요청이 너무 큽니다."))?;
    if bytes.is_empty() {
        return Ok(json!({}));
    }
    serde_json::from_slice(&bytes).map_err(|e| fail(400, &e.to_string()))
}
pub(crate) fn csrf(req: &Request, client: &Client) -> Result<(), ApiError> {
    if req
        .headers()
        .get("x-swttch-csrf")
        .is_some_and(|h| h == client.csrf.as_str())
    {
        Ok(())
    } else {
        Err(fail(403, "Invalid request token"))
    }
}
pub async fn client(
    service: &Service,
    headers: &axum::http::HeaderMap,
    port: u16,
) -> Option<(String, Client)> {
    let prefix = format!("swttch-desktop-{port}=");
    let id = headers
        .get(header::COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .map(str::trim)
        .find_map(|c| c.strip_prefix(&prefix))?;
    service
        .clients
        .lock()
        .await
        .get(id)
        .cloned()
        .map(|row| (id.into(), row))
}

pub async fn dispatch(
    service: Arc<Service>,
    req: Request,
    port: u16,
) -> Result<Response, ApiError> {
    let path = req.uri().path().to_owned();
    let verb = req.method().clone();
    let query = url::form_urlencoded::parse(req.uri().query().unwrap_or("").as_bytes())
        .into_owned()
        .collect::<HashMap<_, _>>();
    if path == "/desktop-api/internal/member-entitlement" {
        let token = req
            .headers()
            .get("x-ccg-token")
            .and_then(|h| h.to_str().ok())
            .unwrap_or("");
        use subtle::ConstantTimeEq;
        if verb != Method::GET
            || !bool::from(token.as_bytes().ct_eq(service.backend.token.as_bytes()))
        {
            return Err(fail(403, "Backend authentication required"));
        }
        let members = service.members.read().await?;
        let account = members["accounts"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["id"] == members["activeAccountId"]);
        let plan = account
            .and_then(|a| a["entitlement"]["plan"].as_str())
            .unwrap_or("free");
        return Ok(reply(200, json!({"isSponsor":plan!="free","plan":plan})));
    }
    let current = client(&service, req.headers(), port).await;
    if path == "/desktop-api/sessions" && verb == Method::POST {
        let native = req
            .headers()
            .get("x-swttch-client")
            .and_then(|h| h.to_str().ok());
        if !matches!(native, Some("web" | "desktop")) {
            return Err(fail(403, "Missing client header"));
        }
        let (id, client, new) =
            if let Some((id, client)) = current {
                (id, client, false)
            } else {
                let mut client = Client {
                    id: String::new(),
                    csrf: util::random_hex(24),
                    persist: native == Some("desktop"),
                    project: None,
                    chat_url: None,
                    restored_terminals: HashMap::new(),
                };
                if client.persist {
                    if let Some(saved) = workspace::Entity::find_by_id("desktop")
                        .one(&service.store.db)
                        .await?
                    {
                        if let Some(project) =
                            service.store.projects().await?.iter().find(|p| {
                                p["id"].as_i64() == saved.project_id && p["hiddenAt"] == 0
                            })
                        {
                            let path = project["path"].as_str().unwrap();
                            client.project = Some(path.into());
                            client.chat_url = Some(util::session_url(
                                path,
                                saved.session_id.as_deref(),
                                "restore",
                                service.backend.target_port,
                            )?);
                        }
                    }
                }
                let id = util::random_hex(32);
                service
                    .clients
                    .lock()
                    .await
                    .insert(id.clone(), client.clone());
                (id, client, true)
            };
        let mut response = reply(
            201,
            json!({"csrf":client.csrf,"state":service.state(&client).await?}),
        );
        if new {
            response.headers_mut().insert(
                header::SET_COOKIE,
                format!("swttch-desktop-{port}={id}; HttpOnly; SameSite=Strict; Path=/")
                    .parse()
                    .unwrap(),
            );
        }
        return Ok(response);
    }
    let (id, mut current) =
        current.ok_or_else(|| fail(401, "앱 연결이 만료됐습니다. 새로고침해 주세요."))?;
    if path.starts_with("/desktop-api/member-accounts") {
        method(&req, &["GET", "POST", "PUT", "DELETE"])?;
        if verb != Method::GET {
            csrf(&req, &current)?;
        }
        let data = if verb == Method::GET {
            json!({})
        } else {
            body(req, 8192).await?
        };
        let result = match (path.as_str(), verb.as_str()) {
            ("/desktop-api/member-accounts", "GET") => service.members.read().await,
            ("/desktop-api/member-accounts/auth-config", "GET") => service.members.config().await,
            ("/desktop-api/member-accounts/auth-requests", "POST") => {
                service
                    .members
                    .begin(&current.csrf, data["provider"].as_str())
                    .await
            }
            ("/desktop-api/member-accounts/email-auth", "POST") => {
                service.members.email(data).await
            }
            ("/desktop-api/member-accounts/auth-polls", "POST") => {
                service
                    .members
                    .poll(&current.csrf, data["id"].as_str().unwrap_or(""))
                    .await
            }
            ("/desktop-api/member-accounts/auth-requests", "DELETE") => {
                service
                    .members
                    .cancel(&current.csrf, data["id"].as_str().unwrap_or(""))
                    .await;
                Ok(json!({}))
            }
            ("/desktop-api/member-accounts/active", "PUT") => {
                service
                    .members
                    .select(data["accountId"].as_str().unwrap_or(""))
                    .await
            }
            ("/desktop-api/member-accounts", "DELETE") => {
                service
                    .members
                    .logout(data["accountId"].as_str().unwrap_or(""))
                    .await
            }
            _ => return Err(fail(404, "Member endpoint not found.")),
        };
        service.broadcast();
        return result
            .map(|v| {
                reply(
                    if path.ends_with("/auth-requests") && verb == Method::POST {
                        201
                    } else {
                        200
                    },
                    v,
                )
            })
            .map_err(|e| {
                let status = e
                    .downcast_ref::<crate::member_auth::RemoteError>()
                    .filter(|e| e.status == 409)
                    .map(|_| 409)
                    .unwrap_or(400);
                ApiError::new(status, e.to_string())
            });
    }
    if !["/desktop-api/events", "/desktop-api/settings"].contains(&path.as_str())
        && service.members.read().await?["activeAccountId"].is_null()
    {
        return Err(fail(401, "Sign in to your Swttch account."));
    }
    if path == "/desktop-api/settings" {
        let (ready, message) = service.backend.status().await;
        if !ready {
            let _ = service.backend.start().await;
            if !service.backend.status().await.0 {
                return Err(ApiError::new(503, message));
            }
        }
        if verb == Method::GET {
            return Ok(reply(200, service.store.settings().await?));
        }
        method(&req, &["PATCH"])?;
        if service.members.read().await?["activeAccountId"].is_null() {
            return Err(fail(401, "Sign in to your Swttch account."));
        }
        csrf(&req, &current)?;
        let _guard = service.settings.device.lock().await;
        let data = body(req, 8192).await?;
        let mut result = service
            .store
            .write_settings(&data["patch"], data["initialize"] == true)
            .await?;
        let values = result["values"].clone();
        service.broadcast();
        if data["initialize"] != true
            && (data["patch"]["general"].get("language").is_some()
                || data["patch"]["general"].get("direction").is_some())
        {
            let language = values["general"]["language"].as_str().unwrap_or("english");
            let direction = values["general"]["direction"].as_str().unwrap_or("auto");
            let direction = if direction == "auto" {
                if ["arabic", "persian"].contains(&language) {
                    "rtl"
                } else {
                    "ltr"
                }
            } else {
                direction
            };
            let mut commands = vec![];
            if data["patch"]["general"].get("language").is_some() {
                commands.push(("uiLanguage", language));
            }
            commands.push(("uiDirection", direction));
            let mut errors = vec![];
            for (key, value) in commands {
                match service.backend.rpc("SAVE_SETTINGS",json!({"key":key,"value":value,"scope":"global"}),15000).await{Ok(v) if v["status"]=="ok"=>{},Ok(v)=>errors.push(json!({"key":key,"message":v["error"].as_str().unwrap_or("Plugin settings update failed")})),Err(e)=>errors.push(json!({"key":key,"message":e.to_string()}))}
            }
            result["propagation"] = if errors.is_empty() {
                json!({"status":"synced"})
            } else {
                json!({"status":"failed","errors":errors})
            };
        }
        return Ok(reply(200, result));
    }
    if path == "/desktop-api/events" && verb == Method::GET {
        let mut events = service.events.subscribe();
        let mut shutdown = service.shutdown.subscribe();
        let shared = service.clone();
        let client = current.clone();
        let stream = async_stream::stream! {if let Ok(state)=shared.state(&client).await{yield Ok::<_,std::convert::Infallible>(axum::response::sse::Event::default().data(state.to_string()));}
            while let Ok(())|Err(tokio::sync::broadcast::error::RecvError::Lagged(_))=tokio::select!{_=shutdown.changed()=>Err(tokio::sync::broadcast::error::RecvError::Closed),result=events.recv()=>result}{let client=shared.clients.lock().await.get(&id).cloned();if let Some(client)=client{if let Ok(state)=shared.state(&client).await{yield Ok(axum::response::sse::Event::default().data(state.to_string()));}}else{break;}}
        };
        let mut response = axum::response::Sse::new(stream)
            .keep_alive(
                axum::response::sse::KeepAlive::default()
                    .interval(std::time::Duration::from_secs(15)),
            )
            .into_response();
        response
            .headers_mut()
            .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
        return Ok(response);
    }
    if path == "/desktop-api/project-imports" {
        method(&req, &["POST"])?;
        csrf(&req, &current)?;
        let mut result = crate::project_import::import(
            &service.store,
            &dirs::home_dir().unwrap().join(".claude-code-gui"),
        )
        .await?;
        service.revisions.lock().await[0] += 1;
        service.broadcast();
        result["state"] = service.state(&current).await?;
        return Ok(reply(201, result));
    }
    if path == "/desktop-api/folder-selections" {
        method(&req, &["POST"])?;
        csrf(&req, &current)?;
        let mut shutdown = service.shutdown.subscribe();
        if *shutdown.borrow() {
            return Err(fail(503, "Desktop is shutting down."));
        }
        let _guard = tokio::select! {
            _=shutdown.changed()=>return Err(fail(503,"Desktop is shutting down.")),
            guard=service.folder_dialog.lock()=>guard,
        };
        let path = tokio::select! {
            _=shutdown.changed()=>return Err(fail(503,"Desktop is shutting down.")),
            path=crate::native::select_directory()=>path?,
        };
        return Ok(reply(201, json!({"path":path})));
    }
    if path == "/desktop-api/projects" {
        if verb == Method::GET {
            return Ok(reply(
                200,
                json!({"projects":service.store.projects().await?,"homeDir":dirs::home_dir()}),
            ));
        }
        method(&req, &["POST"])?;
        csrf(&req, &current)?;
        let data = body(req, 8192).await?;
        let path = data["path"]
            .as_str()
            .filter(|p| std::path::Path::new(p).is_absolute())
            .ok_or_else(|| fail(400, "프로젝트 폴더를 선택해 주세요."))?;
        if !std::path::Path::new(path).is_dir() {
            return Err(fail(400, "파일이 아닌 폴더를 선택해 주세요."));
        }
        let mut fields = json!({});
        for key in ["alias", "description"] {
            if let Some(value) = data.get(key) {
                let text = value
                    .as_str()
                    .ok_or_else(|| fail(400, "이름과 설명은 문자열이어야 합니다."))?
                    .trim();
                fields[key] = if text.is_empty() {
                    Value::Null
                } else {
                    json!(text)
                };
            }
        }
        let project = service.store.create_project(path, fields).await?;
        service.revisions.lock().await[0] += 1;
        service.broadcast();
        return Ok(reply(201, project));
    }
    if path == "/desktop-api/terminals" || path.starts_with("/desktop-api/terminals/") {
        return crate::terminal_api::dispatch(service.clone(), req, &current, &path).await;
    }
    if [
        "/desktop-api/provider-usage",
        "/desktop-api/provider-usage-refreshes",
        "/desktop-api/account-usage",
        "/desktop-api/account-usage-refreshes",
    ]
    .contains(&path.as_str())
    {
        return crate::usage_api::dispatch(service.clone(), req, &current, &path).await;
    }
    if crate::session_api::handles(&path) {
        return crate::session_api::dispatch(service.clone(), req, &current, &path, &query).await;
    }
    if crate::settings_api::handles(&path) {
        return crate::settings_api::dispatch(service.clone(), req, &current, &path, &query).await;
    }
    let segments = path.trim_start_matches('/').split('/').collect::<Vec<_>>();
    if segments.len() == 3 && segments[1] == "projects" {
        method(&req, &["GET", "PATCH", "DELETE"])?;
        if verb != Method::GET {
            csrf(&req, &current)?;
        }
        let id = segments[2].parse::<i64>().unwrap_or(0);
        let rows = service.store.projects().await?;
        let project = rows
            .iter()
            .find(|p| p["id"] == id)
            .ok_or_else(|| fail(404, "등록되지 않은 프로젝트입니다."))?;
        if verb == Method::GET {
            return Ok(reply(200, project.clone()));
        }
        if verb == Method::DELETE {
            let saved = service
                .backend
                .rpc("DELETE_PROJECT", json!({"path":project["path"]}), 15000)
                .await?;
            if saved["status"] == "error" {
                return Err(fail(
                    400,
                    saved["error"]
                        .as_str()
                        .unwrap_or("프로젝트를 삭제하지 못했습니다."),
                ));
            }
            service
                .store
                .update_project(
                    id,
                    json!({"hiddenAt":util::now(),"sessionCount":0,"favoritedAt":0}),
                )
                .await?;
            service.broadcast();
            return Ok(StatusCode::NO_CONTENT.into_response());
        }
        let data = body(req, 8192).await?;
        let mut fields = json!({});
        for key in ["alias", "description"] {
            if let Some(value) = data.get(key) {
                let text = value
                    .as_str()
                    .ok_or_else(|| fail(400, "프로젝트 정보를 확인해 주세요."))?
                    .trim();
                fields[key] = if text.is_empty() {
                    Value::Null
                } else {
                    json!(text)
                };
            }
        }
        if let Some(parent) = data.get("projectId") {
            if !parent.is_null() && parent.as_i64().is_none_or(|v| v <= 0) {
                return Err(fail(400, "부모 프로젝트 ID를 확인해 주세요."));
            }
            fields["projectId"] = parent.clone();
        }
        if let Some(expanded) = data.get("sessionsExpanded") {
            if !expanded.is_boolean() {
                return Err(fail(400, "세션 목록 펼침 상태를 확인해 주세요."));
            }
            fields["sessionsExpanded"] = expanded.clone();
        }
        if let Some(favorite) = data.get("favorite") {
            if !favorite.is_boolean() {
                return Err(fail(400, "고정 상태를 확인해 주세요."));
            }
            fields["favoritedAt"] = json!(if favorite == true { util::now() } else { 0 });
        }
        let row = service.store.update_project(id, fields).await?;
        service.broadcast();
        return Ok(reply(200, row));
    }
    if path == "/desktop-api/project-order" {
        method(&req, &["PUT"])?;
        csrf(&req, &current)?;
        let data = body(req, 8192).await?;
        let ids = data["projectIds"]
            .as_array()
            .context("프로젝트 목록이 변경됐습니다. 새로고침 후 다시 정렬해 주세요.")?
            .iter()
            .map(|v| v.as_i64().context("Invalid project ID"))
            .collect::<anyhow::Result<Vec<_>>>()?;
        service
            .store
            .reorder(
                &ids,
                data["projectId"].as_i64().unwrap_or(0),
                data["favorite"].as_bool().context("Invalid favorite")?,
            )
            .await?;
        service.broadcast();
        return Ok(reply(
            200,
            json!({"projects":service.store.projects().await?,"homeDir":dirs::home_dir()}),
        ));
    }
    if path == "/desktop-api/workspace-layout" || path == "/desktop-api/workspace-restorations" {
        method(
            &req,
            if path.ends_with("restorations") {
                &["POST"]
            } else {
                &["GET", "PUT"]
            },
        )?;
        if verb != Method::GET {
            csrf(&req, &current)?;
        }
        let _guard = service.workspace_lock.lock().await;
        if verb == Method::PUT {
            let data = body(req, 60000).await?;
            let revision = data["expectedRevision"].as_i64().ok_or_else(|| {
                fail(
                    409,
                    "Workspace revision conflict. Reload before editing this workspace.",
                )
            })?;
            let bindings = data.get("terminalBindings").cloned().unwrap_or(json!([]));
            let bindings = bindings
                .as_array()
                .filter(|rows| {
                    rows.len() <= 64
                        && rows
                            .iter()
                            .all(|row| row["tabId"].is_string() && row["terminalId"].is_string())
                })
                .context("터미널 연결 정보를 확인해 주세요.")?;
            let result =
                crate::workspace_record::write(&service.store.home, &data["snapshot"], revision)
                    .map_err(|e| {
                        ApiError::new(
                            if e.to_string().contains("conflict") {
                                409
                            } else {
                                400
                            },
                            e.to_string(),
                        )
                    })?;
            for binding in bindings {
                let tid = binding["terminalId"].as_str().unwrap();
                if service.terminals.get(tid, &current.csrf).is_some() {
                    current
                        .restored_terminals
                        .insert(binding["tabId"].as_str().unwrap().into(), tid.into());
                }
            }
            service.clients.lock().await.insert(id, current);
            return Ok(reply(200, result));
        }
        let mut record = crate::workspace_record::read(&service.store.home)?;
        if verb == Method::GET || record.is_null() {
            return Ok(reply(200, record));
        }
        if !service.backend.status().await.0 {
            return Err(fail(
                503,
                "채팅 환경을 준비한 뒤 복원을 다시 시도해 주세요.",
            ));
        }
        record["layout"] =
            crate::restoration::restore(&service, record["layout"].clone(), &mut current).await;
        service.clients.lock().await.insert(id, current);
        return Ok(reply(200, record));
    }
    if path == "/desktop-api/workspace" {
        if verb == Method::GET {
            return Ok(reply(200, service.state(&current).await?));
        }
        method(&req, &["PUT", "PATCH", "DELETE"])?;
        csrf(&req, &current)?;
        if verb == Method::DELETE {
            current.project = None;
            current.chat_url = None;
        } else {
            let data = body(req, 8192).await?;
            let project_id = data["projectId"]
                .as_i64()
                .filter(|id| *id > 0)
                .ok_or_else(|| fail(400, "프로젝트 ID를 확인해 주세요."))?;
            let projects = service.store.projects().await?;
            let project = projects
                .iter()
                .find(|p| p["id"] == project_id && p["hiddenAt"] == 0)
                .ok_or_else(|| fail(400, "등록되지 않은 프로젝트입니다."))?;
            let path = project["path"].as_str().unwrap();
            if !std::path::Path::new(path).is_dir() {
                return Err(fail(
                    400,
                    "프로젝트 폴더를 찾을 수 없습니다. 경로를 확인해 주세요.",
                ));
            }
            let pair = service.backend.pair().await?;
            let uid = data.get("sessionId").and_then(Value::as_str);
            if data.get("sessionId").is_some() && !uid.is_some_and(util::valid_session_id) {
                return Err(fail(400, "올바른 세션을 선택해 주세요."));
            }
            if verb == Method::PATCH {
                let uid = uid.unwrap_or("");
                if crate::session_sync::find(&service.store, uid)
                    .await?
                    .is_none()
                {
                    let mut offset = 0;
                    loop {
                        let page=service.backend.rpc("GET_SESSIONS",json!({"workingDir":path,"includeNested":false,"offset":offset,"limit":30}),15000).await?;
                        if page["status"] != "ok" || !page["serviceError"].is_null() {
                            return Err(fail(502, "Could not verify the new session."));
                        }
                        let rows = page["sessions"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter(|row| row["sessionId"] == uid && row["sessionDir"] == path)
                            .cloned()
                            .collect::<Vec<_>>();
                        if !rows.is_empty() {
                            crate::session_sync::discover(&service, &rows).await?;
                            break;
                        }
                        let next = page["nextOffset"].as_i64().unwrap_or(0);
                        if page["hasMore"] != true || next <= offset {
                            break;
                        }
                        offset = next;
                    }
                }
                let row = crate::session_sync::find(&service.store, uid).await?;
                if row.is_none_or(|r| r.project_id != project["id"].as_i64()) {
                    return Err(fail(400, "현재 프로젝트의 세션을 선택해 주세요."));
                }
            }
            service
                .store
                .remember(project["id"].as_i64().unwrap())
                .await?;
            current.project = Some(path.into());
            current.chat_url = Some(util::session_url(
                path,
                uid,
                &pair,
                service.backend.target_port,
            )?);
            if current.persist {
                let model = workspace::ActiveModel {
                    id: Set("desktop".into()),
                    project_id: Set(Some(project_id)),
                    session_id: Set(uid.map(str::to_owned)),
                };
                if workspace::Entity::find_by_id("desktop")
                    .one(&service.store.db)
                    .await?
                    .is_some()
                {
                    model.update(&service.store.db).await?;
                } else {
                    model.insert(&service.store.db).await?;
                }
            }
        }
        service.clients.lock().await.insert(id, current.clone());
        service.broadcast();
        return Ok(reply(200, service.state(&current).await?));
    }
    if path == "/desktop-api/backend-restarts" {
        method(&req, &["POST"])?;
        csrf(&req, &current)?;
        let _ = service.restart().await;
        service.broadcast();
        return Ok(reply(200, service.state(&current).await?));
    }
    // Additional resource families are implemented in their own modules.
    let _ = query;
    Err(fail(404, "Not found"))
}
