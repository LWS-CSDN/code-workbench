use crate::{
    api::{body, csrf, fail, method, reply, ApiError},
    entities::session,
    service::{Client, Service},
    session_sync,
};
use anyhow::Context;
use axum::{
    extract::Request,
    http::{Method, StatusCode},
    response::{IntoResponse, Response},
};
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, EntityTrait, IntoActiveModel, QueryFilter,
};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};
pub fn handles(path: &str) -> bool {
    path.starts_with("/desktop-api/projects/")
        && (path.contains("/sessions")
            || path.ends_with("/session-imports")
            || path.ends_with("/session-scope"))
        || [
            "/desktop-api/active-sessions",
            "/desktop-api/favorite-sessions",
            "/desktop-api/session-source-syncs",
            "/desktop-api/chat-settings/session-import-preparations",
        ]
        .contains(&path)
}
pub fn scope(projects: &[Value], id: i64, nested: bool) -> Vec<Value> {
    let mut ids = HashSet::from([id]);
    if nested {
        loop {
            let before = ids.len();
            for row in projects {
                if row["projectId"]
                    .as_i64()
                    .is_some_and(|id| ids.contains(&id))
                    && row["hiddenAt"] == 0
                {
                    if let Some(id) = row["id"].as_i64() {
                        ids.insert(id);
                    }
                }
            }
            if before == ids.len() {
                break;
            }
        }
    }
    projects
        .iter()
        .filter(|p| p["id"].as_i64().is_some_and(|id| ids.contains(&id)))
        .cloned()
        .collect()
}
fn pagination(
    query: &HashMap<String, String>,
    default: i64,
) -> Result<(usize, Option<usize>), ApiError> {
    let offset = query
        .get("offset")
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(if query.contains_key("offset") { -1 } else { 0 });
    let limit = query
        .get("limit")
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(if query.contains_key("limit") {
            -1
        } else {
            default
        });
    if offset < 0 || (query.get("limit").is_none_or(|s| s != "all") && !(1..=100).contains(&limit))
    {
        return Err(fail(400, "페이지 범위를 확인해 주세요."));
    }
    Ok((
        offset as usize,
        if query.get("limit").is_some_and(|s| s == "all") {
            None
        } else {
            Some(limit as usize)
        },
    ))
}
async fn import(service: &Arc<Service>, project: &Value, nested: bool) -> Result<usize, ApiError> {
    let projects = scope(
        &service.store.projects().await?,
        project["id"].as_i64().unwrap(),
        nested,
    );
    let mut total = 0;
    for project in projects {
        let mut offset = 0;
        loop {
            let page=service.backend.rpc("GET_SESSIONS",json!({"workingDir":project["path"],"includeNested":false,"offset":offset,"limit":30}),15000).await?;
            if page["status"] == "error" || !page["serviceError"].is_null() {
                return Err(fail(
                    400,
                    page["error"]
                        .as_str()
                        .unwrap_or("세션을 가져오지 못했습니다."),
                ));
            }
            let entries = page["sessions"].as_array().cloned().unwrap_or_default();
            session_sync::discover(service, &entries).await?;
            total += entries.len();
            let next = page["nextOffset"].as_i64().unwrap_or(0);
            if page["hasMore"] != true || next <= offset {
                break;
            }
            offset = next;
        }
    }
    service.revisions.lock().await[0] += 1;
    service.broadcast();
    Ok(total)
}
pub async fn dispatch(
    service: Arc<Service>,
    req: Request,
    client: &Client,
    path: &str,
    query: &HashMap<String, String>,
) -> Result<Response, ApiError> {
    let verb = req.method().clone();
    if path == "/desktop-api/chat-settings/session-import-preparations" {
        method(&req, &["POST"])?;
        csrf(&req, client)?;
        let data = body(req, 8192).await?;
        let projects = service.store.projects().await?;
        let project = projects
            .iter()
            .find(|p| p["id"] == data["projectId"] && p["hiddenAt"] == 0)
            .ok_or_else(|| fail(404, "Project not found."))?;
        let result = service
            .backend
            .rpc(
                "UPDATE_SESSIONS_ENTRYPOINT",
                json!({"workingDir":project["path"]}),
                15000,
            )
            .await
            .map_err(|e| ApiError::new(502, e.to_string()))?;
        if result["status"] != "ok" || !result["updated"].is_array() {
            return Err(fail(
                502,
                result["error"].as_str().unwrap_or(
                    "Could not prepare sessions. Update the chat runtime and try again.",
                ),
            ));
        }
        return Ok(reply(200, result));
    }
    if path == "/desktop-api/session-source-syncs" {
        method(&req, &["POST"])?;
        csrf(&req, client)?;
        let data = body(req, 8192).await?;
        let uids = if let Some(uids) = data.get("uids") {
            uids.as_array()
                .filter(|rows| rows.iter().all(Value::is_string))
                .context("세션 UID 목록을 확인해 주세요.")?
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect::<Vec<_>>()
        } else {
            service
                .store
                .sessions()
                .await?
                .iter()
                .map(|r| r.uid.clone())
                .collect()
        };
        let mut seen = HashSet::new();
        let mut results = vec![];
        for uid in uids {
            if !seen.insert(uid.clone()) {
                continue;
            }
            let result = match session_sync::sync(&service, &uid).await {
                Ok(value) => json!({"uid":uid,"status":"fulfilled","session":value}),
                Err(error) => json!({"uid":uid,"status":"rejected","error":error.to_string()}),
            };
            results.push(result);
        }
        service.revisions.lock().await[0] += 1;
        service.broadcast();
        return Ok(reply(201, json!({"results":results})));
    }
    let projects = service.store.projects().await?;
    if [
        "/desktop-api/active-sessions",
        "/desktop-api/favorite-sessions",
    ]
    .contains(&path)
    {
        method(&req, &["GET"])?;
        let (offset, limit) = pagination(query, 5)?;
        if limit.is_none() {
            return Err(fail(400, "페이지 범위를 확인해 주세요."));
        }
        let active = path.ends_with("active-sessions");
        let mut rows = service
            .store
            .sessions()
            .await?
            .into_iter()
            .filter(|row| {
                (if active {
                    row.is_open
                } else {
                    row.favorited_at > 0
                }) && projects
                    .iter()
                    .any(|p| p["id"].as_i64() == row.project_id && p["hiddenAt"] == 0)
            })
            .collect::<Vec<_>>();
        rows.sort_by(|a, b| {
            if active {
                b.activity_updated_at
                    .cmp(&a.activity_updated_at)
                    .then(b.last_timestamp.cmp(&a.last_timestamp))
                    .then(a.uid.cmp(&b.uid))
            } else {
                b.favorited_at.cmp(&a.favorited_at).then(a.uid.cmp(&b.uid))
            }
        });
        let total = rows.len();
        let rows = rows
            .iter()
            .skip(offset)
            .take(limit.unwrap())
            .map(|row| {
                let project = projects
                    .iter()
                    .find(|p| p["id"].as_i64() == row.project_id)
                    .unwrap();
                json!({"projectId":project["id"],"session":session_sync::entry(row,project)})
            })
            .collect::<Vec<_>>();
        let next = offset + rows.len();
        return Ok(reply(
            200,
            json!({"rows":rows,"total":total,"nextOffset":next,"hasMore":next<total}),
        ));
    }
    let parts = path.trim_start_matches('/').split('/').collect::<Vec<_>>();
    let project_id = parts
        .get(2)
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0);
    let project = projects
        .iter()
        .find(|p| p["id"] == project_id)
        .ok_or_else(|| fail(404, "등록되지 않은 프로젝트입니다."))?;
    if path.ends_with("/session-scope") {
        method(&req, &["GET", "PATCH"])?;
        if verb == Method::PATCH {
            csrf(&req, client)?;
            let data = body(req, 8192).await?;
            let value = data["includeNestedSessions"]
                .as_bool()
                .context("하위 프로젝트 포함 여부를 확인해 주세요.")?;
            let saved=service.backend.rpc("SAVE_SETTINGS",json!({"key":"includeNestedSessions","value":value,"scope":"project","workingDir":project["path"]}),15000).await?;
            if saved["status"] == "error" {
                return Err(fail(
                    400,
                    saved["error"]
                        .as_str()
                        .unwrap_or("설정을 저장하지 못했습니다."),
                ));
            }
            service.broadcast();
        }
        let settings = service
            .backend
            .rpc("GET_SETTINGS", json!({"workingDir":project["path"]}), 15000)
            .await?;
        return Ok(reply(
            200,
            json!({"includeNestedSessions":settings["settings"]["includeNestedSessions"]==true,"projects":scope(&projects,project_id,true).into_iter().filter(|p|p["id"]!=project_id).collect::<Vec<_>>()}),
        ));
    }
    if path.ends_with("/session-imports") {
        method(&req, &["POST"])?;
        csrf(&req, client)?;
        let data = body(req, 8192).await?;
        if data.get("includeNested").is_some_and(|v| !v.is_boolean()) {
            return Err(fail(400, "하위 프로젝트 포함 여부를 확인해 주세요."));
        }
        let imported = import(&service, project, data["includeNested"] == true).await?;
        return Ok(reply(201, json!({"imported":imported})));
    }
    if parts.len() == 4 {
        method(&req, &["GET"])?;
        let (offset, limit) = pagination(query, 30)?;
        let scoped = scope(
            &projects,
            project_id,
            query.get("includeNested").is_some_and(|s| s == "true"),
        );
        let mut rows = service
            .store
            .sessions()
            .await?
            .into_iter()
            .filter(|r| scoped.iter().any(|p| p["id"].as_i64() == r.project_id))
            .collect::<Vec<_>>();
        rows.sort_by(|a, b| {
            b.last_timestamp
                .as_ref()
                .or(b.created_at.as_ref())
                .cmp(&a.last_timestamp.as_ref().or(a.created_at.as_ref()))
                .then(a.uid.cmp(&b.uid))
        });
        let total = rows.len();
        let sessions = rows
            .iter()
            .skip(offset)
            .take(limit.unwrap_or(usize::MAX))
            .map(|row| {
                session_sync::entry(
                    row,
                    projects
                        .iter()
                        .find(|p| p["id"].as_i64() == row.project_id)
                        .unwrap(),
                )
            })
            .collect::<Vec<_>>();
        let next = offset + sessions.len();
        return Ok(reply(
            200,
            json!({"sessions":sessions,"total":total,"nextOffset":next,"hasMore":next<total,"scopeDirCount":scoped.len()}),
        ));
    }
    let receipt = parts.get(5) == Some(&"read-receipts");
    method(
        &req,
        if receipt {
            &["POST"]
        } else {
            &["GET", "PATCH", "DELETE"]
        },
    )?;
    if verb != Method::GET {
        csrf(&req, client)?;
    }
    let uid = parts.get(4).copied().unwrap_or("");
    if !uid.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return Err(fail(400, "세션 ID를 확인해 주세요."));
    }
    let row = session_sync::find(&service.store, uid)
        .await?
        .ok_or_else(|| fail(404, "이 프로젝트에 없는 세션입니다."))?;
    let owner = scope(&projects, project_id, true)
        .into_iter()
        .find(|p| p["id"].as_i64() == row.project_id)
        .ok_or_else(|| fail(404, "이 프로젝트에 없는 세션입니다."))?;
    if verb == Method::GET {
        return Ok(reply(
            200,
            json!({"session":session_sync::entry(&row,&owner)}),
        ));
    }
    if verb == Method::PATCH {
        let data = body(req, 8192).await?;
        if let Some(favorite) = data.get("favorite") {
            if !favorite.is_boolean() || data.get("title").is_some() {
                return Err(fail(400, "즐겨찾기 여부를 확인해 주세요."));
            }
            let favorite = if favorite == true {
                if row.favorited_at > 0 {
                    row.favorited_at
                } else {
                    crate::util::now()
                }
            } else {
                0
            };
            let mut model = row.into_active_model();
            model.favorited_at = Set(favorite);
            let row = model.update(&service.store.db).await?;
            service.broadcast();
            return Ok(reply(
                200,
                json!({"session":session_sync::entry(&row,&owner)}),
            ));
        }
        let title = data["title"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .context("세션 이름을 입력해 주세요.")?;
        crate::session_rename::rename(&service, uid, title.trim(), owner["path"].as_str().unwrap())
            .await?;
        let synced = session_sync::sync(&service, uid).await?;
        service.broadcast();
        return Ok(reply(200, json!({"status":"ok","session":synced})));
    }
    let result = service
        .backend
        .rpc(
            if receipt {
                "MARK_SESSION_READ"
            } else {
                "DELETE_SESSION"
            },
            json!({"sessionId":uid,"workingDir":owner["path"]}),
            15000,
        )
        .await?;
    if result["status"] == "error" {
        return Err(fail(
            400,
            result["error"]
                .as_str()
                .unwrap_or("세션을 변경하지 못했습니다."),
        ));
    }
    if !receipt {
        session::Entity::delete_many()
            .filter(session::Column::Uid.eq(uid))
            .exec(&service.store.db)
            .await?;
        let mut clients = service.clients.lock().await;
        for client in clients.values_mut() {
            if client
                .chat_url
                .as_ref()
                .and_then(|s| url::Url::parse(s).ok())
                .is_some_and(|url| url.path() == format!("/sessions/{uid}"))
            {
                client.chat_url = None;
                client.project = None;
            }
        }
    }
    service.broadcast();
    Ok(StatusCode::NO_CONTENT.into_response())
}
