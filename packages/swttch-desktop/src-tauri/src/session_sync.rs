use crate::{
    entities::session,
    service::Service,
    store::{merge_object, Store},
    util::now,
};
use anyhow::{bail, Context, Result};
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, EntityTrait, IntoActiveModel, QueryFilter,
};
use serde_json::{json, Value};
use std::{path::PathBuf, sync::Arc};
pub fn display_title(row: &session::Model) -> String {
    row.custom_title
        .clone()
        .filter(|s| !s.is_empty())
        .or_else(|| row.alias.clone().filter(|s| !s.is_empty()))
        .or_else(|| row.data["sourceInfo"]["title"].as_str().map(str::to_owned))
        .or_else(|| row.title.clone().filter(|s| !s.is_empty()))
        .unwrap_or_else(|| "No title".into())
}
pub fn entry(row: &session::Model, project: &Value) -> Value {
    let mut value = row.data.clone();
    if !value.is_object() {
        value = json!({});
    }
    merge_object(
        &mut value,
        &json!({"sessionId":row.uid,"sessionDir":project["path"],"title":display_title(row),"createdAt":row.created_at,"lastTimestamp":row.last_timestamp,"isOpen":row.is_open,"activity":row.activity,"favoritedAt":row.favorited_at}),
    );
    value
}
pub async fn find(store: &Store, uid: &str) -> Result<Option<session::Model>> {
    Ok(session::Entity::find()
        .filter(session::Column::Uid.eq(uid))
        .one(&store.db)
        .await?)
}
pub async fn discover(service: &Arc<Service>, entries: &[Value]) -> Result<()> {
    let projects = service.store.projects().await?;
    for entry in entries {
        let Some(uid) = entry["sessionId"].as_str() else {
            continue;
        };
        let Some(project) = projects.iter().find(|p| p["path"] == entry["sessionDir"]) else {
            continue;
        };
        let previous = find(&service.store, uid).await?;
        let mut data = previous
            .as_ref()
            .map(|r| r.data.clone())
            .unwrap_or(json!({}));
        merge_object(&mut data, entry);
        let mut row = previous
            .clone()
            .map(IntoActiveModel::into_active_model)
            .unwrap_or_else(|| session::ActiveModel {
                uid: Set(uid.into()),
                favorited_at: Set(0),
                is_open: Set(false),
                activity: Set("idle".into()),
                activity_updated_at: Set(0),
                source_synced_at: Set(0),
                data: Set(json!({})),
                ..Default::default()
            });
        row.project_id = Set(project["id"].as_i64());
        row.data = Set(data);
        row.created_at = Set(entry["createdAt"].as_str().map(str::to_owned));
        row.last_timestamp = Set(entry["lastTimestamp"].as_str().map(str::to_owned));
        if previous.is_none() {
            row.title = Set(entry["title"].as_str().map(str::to_owned));
        }
        row.save(&service.store.db).await?;
        let _ = sync(service, uid).await;
    }
    Ok(())
}
pub fn sessions_path(path: &str) -> PathBuf {
    let config = std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| dirs::home_dir().unwrap().join(".claude"));
    let path = if cfg!(target_os = "linux")
        && (path.starts_with("//wsl.localhost/") || path.starts_with("//wsl$/"))
    {
        let parts = path.split('/').collect::<Vec<_>>();
        format!("/{}", parts.get(4..).unwrap_or(&[]).join("/"))
    } else {
        path.into()
    };
    // The CLI normalizes UTF-16 code units with a JavaScript non-Unicode regex.
    let normalized = path
        .encode_utf16()
        .map(|c| {
            if c <= 127 && (c as u8).is_ascii_alphanumeric() {
                char::from(c as u8)
            } else {
                '-'
            }
        })
        .collect::<String>();
    config.join("projects").join(normalized)
}
pub async fn sync(service: &Arc<Service>, uid: &str) -> Result<Value> {
    if uid.is_empty() || !uid.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        bail!("세션 UID를 확인해 주세요.");
    }
    let row = find(&service.store, uid)
        .await?
        .context("등록되지 않은 세션입니다.")?;
    let projects = service.store.projects().await?;
    let project = projects
        .iter()
        .find(|p| p["id"].as_i64() == row.project_id)
        .context("세션의 프로젝트를 찾지 못했습니다.")?;
    let path = project["path"].as_str().context("Invalid project path")?;
    let directory = sessions_path(path);
    let src = directory.join(format!("{uid}.jsonl"));
    let before = std::fs::metadata(&src)?;
    let aliases = std::fs::read(directory.join(".claude-code-gui-session-titles.json"))
        .ok()
        .and_then(|data| serde_json::from_slice::<Value>(&data).ok())
        .unwrap_or(json!({}));
    let alias = aliases[uid]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .map(str::to_owned);
    let settings = service
        .backend
        .rpc("GET_SETTINGS", json!({"workingDir":path}), 15000)
        .await?;
    if settings["status"] == "error" {
        bail!(
            "{}",
            settings["error"]
                .as_str()
                .unwrap_or("Could not read session title settings.")
        );
    }
    let include = settings["settings"]["sessionTitleFromLastPrompt"] != false;
    let source = src.clone();
    let alias_scan = alias.clone();
    let (info, head, tail) = tokio::task::spawn_blocking(move || {
        crate::source_parser::scan(&source, include, alias_scan.as_deref())
    })
    .await??;
    let after = std::fs::metadata(&src)?;
    if before.len() != after.len() || before.modified()? != after.modified()? {
        bail!("세션 소스가 읽는 중 변경되었습니다. 다시 소스 싱크해 주세요.");
    }
    let mut data = row.data.clone();
    data["sourceInfo"] = info.clone();
    data["sourceHead"] = head.clone();
    data["sourceTail"] = tail.clone();
    let mut model = row.into_active_model();
    model.src = Set(Some(src.to_string_lossy().into()));
    model.title = Set(head["summary"]
        .as_str()
        .or(tail["summary"].as_str())
        .or(head["title"].as_str())
        .map(str::to_owned));
    model.custom_title = Set(tail["customTitle"]
        .as_str()
        .or(head["customTitle"].as_str())
        .map(str::to_owned));
    model.alias = Set(alias);
    model.created_at = Set(info["createdAt"].as_str().map(str::to_owned));
    model.last_timestamp = Set(info["lastTimestamp"].as_str().map(str::to_owned));
    model.source_mtime = Set(Some(
        after
            .modified()?
            .duration_since(std::time::UNIX_EPOCH)?
            .as_millis() as i64,
    ));
    model.source_size = Set(Some(after.len() as i64));
    model.source_synced_at = Set(now());
    model.data = Set(data);
    let saved = model.update(&service.store.db).await?;
    Ok(serde_json::to_value(saved)?)
}
pub async fn activity(service: &Arc<Service>, snapshot: &Value) -> Result<()> {
    let open = snapshot["open"].as_array().cloned().unwrap_or_default();
    let rows = service.store.sessions().await?;
    for row in rows {
        let is_open = open.iter().any(|id| id == &row.uid);
        let activity = if is_open {
            snapshot["activity"][&row.uid].as_str().unwrap_or("idle")
        } else {
            "idle"
        };
        if row.is_open != is_open || row.activity != activity {
            let mut model = row.into_active_model();
            model.is_open = Set(is_open);
            model.activity = Set(activity.into());
            model.activity_updated_at = Set(now());
            model.update(&service.store.db).await?;
        }
    }
    *service.activity.write().await = snapshot.clone();
    service.revisions.lock().await[1] += 1;
    service.broadcast();
    Ok(())
}
