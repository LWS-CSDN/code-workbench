use crate::{
    entities::project,
    store::{validate_hierarchy, Store},
};
use anyhow::{bail, Context, Result};
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, EntityTrait, IntoActiveModel, QueryFilter,
    TransactionTrait,
};
use serde_json::{json, Value};
use std::{collections::HashSet, path::Path};
pub async fn import(store: &Store, source: &Path) -> Result<Value> {
    let text = std::fs::read_to_string(source.join("entities/project/projects.entity.jsonl"))
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                anyhow::anyhow!("~/.claude-code-gui에서 프로젝트 엔티티 JSONL을 찾지 못했습니다.")
            } else {
                error.into()
            }
        })?;
    let mut paths = HashSet::new();
    let mut entries = vec![];
    for (index, line) in text.lines().enumerate() {
        if line.trim().is_empty() {
            continue;
        }
        let entry: Value = serde_json::from_str(line)
            .map_err(|_| anyhow::anyhow!("프로젝트 파일 {}행을 읽지 못했습니다.", index + 1))?;
        let path = entry["path"]
            .as_str()
            .filter(|p| Path::new(p).is_absolute())
            .with_context(|| {
                format!("프로젝트 파일 {}행의 경로가 올바르지 않습니다.", index + 1)
            })?;
        if !paths.insert(path.to_owned()) {
            bail!("원본 프로젝트 파일에 중복 경로가 있습니다.");
        }
        entries.push(entry);
    }
    let tx = store.db.begin().await?;
    let (mut imported, mut enriched, mut unchanged) = (0, 0, 0);
    let mut inferred = HashSet::new();
    for entry in &entries {
        let path = entry["path"].as_str().unwrap();
        let saved = project::Entity::find()
            .filter(project::Column::Path.eq(path))
            .one(&tx)
            .await?;
        if saved
            .as_ref()
            .is_some_and(|r| r.data.as_object().is_some_and(|d| !d.is_empty()))
        {
            unchanged += 1;
            continue;
        }
        let is_new = saved.is_none();
        let rows = project::Entity::find().all(&tx).await?;
        let mut model = saved
            .map(IntoActiveModel::into_active_model)
            .unwrap_or_else(|| project::ActiveModel {
                path: Set(path.into()),
                opened_at: Set(0),
                sessions_expanded: Set(false),
                sort_order: Set(rows.iter().map(|r| r.sort_order).max().unwrap_or(-1) + 1),
                ..Default::default()
            });
        if let Some(id) = entry["id"]
            .as_i64()
            .filter(|id| id.unsigned_abs() <= 9007199254740991)
        {
            model.id = Set(id);
        }
        model.session_count = Set(entry["sessionCount"].as_i64().unwrap_or(0));
        model.created_at = Set(entry["createdAt"].as_f64().unwrap_or(0.0).into());
        model.last_modified = Set(entry["lastModified"].as_f64().unwrap_or(0.0).into());
        model.favorited_at = Set(entry["favoritedAt"].as_i64().unwrap_or(0));
        model.hidden_at = Set(entry["hiddenAt"].as_i64().unwrap_or(0));
        model.alias = Set(entry["alias"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(str::to_owned));
        model.description = Set(entry["description"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(str::to_owned));
        model.data = Set(entry.clone());
        if is_new {
            model.insert(&tx).await?;
            imported += 1;
        } else {
            project::Entity::update_many()
                .set(model)
                .filter(project::Column::Path.eq(path))
                .exec(&tx)
                .await?;
            enriched += 1;
        }
        inferred.insert(path.to_owned());
    }
    let mut rows = project::Entity::find().all(&tx).await?;
    let original = rows.clone();
    for row in &mut rows {
        if inferred.contains(&row.path) {
            if let Some(parent) = row.data.get("projectId").filter(|v| !v.is_null()) {
                row.project_id = Some(
                    parent
                        .as_i64()
                        .filter(|id| *id > 0)
                        .context("부모 프로젝트가 존재하지 않습니다.")?,
                );
            } else {
                row.project_id = original
                    .iter()
                    .filter(|p| p.id != row.id && Path::new(&row.path).starts_with(&p.path))
                    .max_by_key(|p| p.path.len())
                    .map(|p| p.id);
            }
        }
    }
    validate_hierarchy(&rows)?;
    for row in rows {
        let mut model = row.into_active_model();
        let parent = model.project_id.clone().unwrap();
        model.project_id = Set(parent);
        model.update(&tx).await?;
    }
    tx.commit().await?;
    Ok(json!({"imported":imported,"enriched":enriched,"unchanged":unchanged,"total":entries.len()}))
}
