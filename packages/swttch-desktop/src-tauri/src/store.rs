use crate::{
    entities::{device, member, project, selection, session, workspace},
    util::now,
};
use anyhow::{bail, Context, Result};
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, ConnectOptions, Database, DatabaseConnection,
    EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, TransactionTrait, TryIntoModel,
};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::Arc,
};
use tokio::sync::RwLock;

#[derive(Clone)]
pub struct Store {
    pub db: DatabaseConnection,
    pub home: PathBuf,
    pub plugin: Arc<RwLock<Value>>,
}
impl Store {
    pub async fn open(home: PathBuf) -> Result<Self> {
        std::fs::create_dir_all(&home)?;
        let database = home.join("desktop.sqlite");
        // An opaque SQLite URI preserves Windows drive letters and literal ?, # and % in paths.
        let encoded = percent_encoding::utf8_percent_encode(
            &database.to_string_lossy(),
            percent_encoding::NON_ALPHANUMERIC,
        )
        .to_string();
        let mut options = ConnectOptions::new(format!("sqlite:{encoded}?mode=rwc"));
        options.max_connections(1).sqlx_logging(false);
        let db = Database::connect(options).await?;
        use sea_orm::ConnectionTrait;
        db.execute_unprepared("PRAGMA journal_mode=WAL").await?;
        crate::migrations::migrate(&db).await?;
        Ok(Self {
            db,
            home,
            plugin: Arc::new(RwLock::new(json!({}))),
        })
    }
    pub async fn projects(&self) -> Result<Vec<Value>> {
        Ok(project::Entity::find()
            .order_by_desc(project::Column::OpenedAt)
            .order_by_asc(project::Column::Path)
            .all(&self.db)
            .await?
            .iter()
            .map(project_json)
            .collect())
    }
    pub async fn project(&self, id: i64) -> Result<project::Model> {
        project::Entity::find_by_id(id)
            .one(&self.db)
            .await?
            .context("등록되지 않은 프로젝트입니다.")
    }
    pub async fn recent(&self) -> Result<Vec<String>> {
        Ok(project::Entity::find()
            .filter(project::Column::OpenedAt.gt(0))
            .order_by_desc(project::Column::OpenedAt)
            .all(&self.db)
            .await?
            .into_iter()
            .take(5)
            .map(|row| row.path)
            .collect())
    }
    pub async fn create_project(&self, path: &str, fields: Value) -> Result<Value> {
        let tx = self.db.begin().await?;
        let rows = project::Entity::find().all(&tx).await?;
        let existing = rows.iter().find(|r| r.path == path);
        let mut data = existing.map(|r| r.data.clone()).unwrap_or(json!({}));
        merge_object(&mut data, &fields);
        data["hiddenAt"] = json!(0);
        let mut model = if let Some(row) = existing {
            row.clone().into_active_model()
        } else {
            project::ActiveModel {
                path: Set(path.into()),
                opened_at: Set(0),
                created_at: Set((now() as f64).into()),
                last_modified: Set((now() as f64).into()),
                session_count: Set(0),
                favorited_at: Set(0),
                hidden_at: Set(0),
                alias: Set(None),
                description: Set(None),
                sessions_expanded: Set(false),
                project_id: Set(None),
                sort_order: Set(rows.iter().map(|r| r.sort_order).max().unwrap_or(-1) + 1),
                ..Default::default()
            }
        };
        if let Some(alias) = fields.get("alias") {
            model.alias = Set(alias.as_str().map(str::to_owned));
        }
        if let Some(description) = fields.get("description") {
            model.description = Set(description.as_str().map(str::to_owned));
        }
        model.data = Set(data);
        model.hidden_at = Set(0);
        if let Some(parent) = fields.get("projectId") {
            model.project_id = Set(parent.as_i64());
        } else if existing.is_none() {
            model.project_id = Set(rows
                .iter()
                .filter(|row| Path::new(path).starts_with(&row.path) && row.path != path)
                .max_by_key(|row| row.path.len())
                .map(|row| row.id));
        }
        let saved = model.save(&tx).await?.try_into_model()?;
        let mut updated = rows
            .into_iter()
            .filter(|r| r.id != saved.id)
            .collect::<Vec<_>>();
        updated.push(saved.clone());
        validate_hierarchy(&updated)?;
        tx.commit().await?;
        Ok(project_json(&saved))
    }
    pub async fn update_project(&self, id: i64, fields: Value) -> Result<Value> {
        let tx = self.db.begin().await?;
        let mut rows = project::Entity::find().all(&tx).await?;
        let current = rows
            .iter()
            .find(|r| r.id == id)
            .cloned()
            .context("등록되지 않은 프로젝트입니다.")?;
        let mut model = current.clone().into_active_model();
        let mut data = current.data.clone();
        merge_object(&mut data, &fields);
        model.data = Set(data);
        if let Some(v) = fields.get("projectId") {
            model.project_id = Set(v.as_i64());
            let row = rows.iter_mut().find(|r| r.id == id).unwrap();
            row.project_id = v.as_i64();
            validate_hierarchy(&rows)?;
        }
        if let Some(v) = fields.get("alias") {
            model.alias = Set(v.as_str().map(str::to_owned));
        }
        if let Some(v) = fields.get("description") {
            model.description = Set(v.as_str().map(str::to_owned));
        }
        if let Some(v) = fields.get("sessionsExpanded") {
            model.sessions_expanded = Set(v
                .as_bool()
                .context("세션 목록 펼침 상태를 확인해 주세요.")?);
        }
        if let Some(v) = fields.get("hiddenAt") {
            model.hidden_at = Set(v.as_i64().context("Invalid hiddenAt")?);
        }
        if let Some(v) = fields.get("sessionCount") {
            model.session_count = Set(v.as_i64().context("Invalid sessionCount")?);
        }
        if let Some(v) = fields.get("favoritedAt") {
            let value = v.as_i64().context("Invalid favoritedAt")?;
            model.favorited_at = Set(value);
            if current.hidden_at == 0
                && fields["hiddenAt"].as_i64().unwrap_or(0) == 0
                && (value > 0) != (current.favorited_at > 0)
            {
                let mut visible = rows
                    .iter()
                    .filter(|r| r.hidden_at == 0 && r.id != id)
                    .cloned()
                    .collect::<Vec<_>>();
                visible
                    .sort_by_key(|r| (std::cmp::Reverse(r.favorited_at > 0), r.sort_order, r.id));
                let boundary = visible
                    .iter()
                    .position(|r| r.favorited_at == 0)
                    .unwrap_or(visible.len());
                visible.insert(boundary, current.clone());
                for (order, row) in visible.into_iter().enumerate() {
                    if row.id == id {
                        model.sort_order = Set(order as i64);
                    } else {
                        let mut m = row.into_active_model();
                        m.sort_order = Set(order as i64);
                        m.update(&tx).await?;
                    }
                }
            }
        }
        let saved = model.update(&tx).await?;
        tx.commit().await?;
        Ok(project_json(&saved))
    }
    pub async fn remember(&self, id: i64) -> Result<()> {
        let mut row = self.project(id).await?.into_active_model();
        row.opened_at = Set(now());
        row.update(&self.db).await?;
        Ok(())
    }
    pub async fn reorder(&self, ids: &[i64], moved: i64, favorite: bool) -> Result<()> {
        let tx = self.db.begin().await?;
        let rows = project::Entity::find()
            .filter(project::Column::HiddenAt.eq(0))
            .all(&tx)
            .await?;
        if rows.len() != ids.len()
            || ids.iter().collect::<HashSet<_>>().len() != ids.len()
            || !ids.contains(&moved)
            || ids.iter().any(|id| !rows.iter().any(|r| r.id == *id))
        {
            bail!("프로젝트 목록이 변경됐습니다. 새로고침 후 다시 정렬해 주세요.");
        }
        let mut general = false;
        for (order, id) in ids.iter().enumerate() {
            let row = rows.iter().find(|r| r.id == *id).unwrap();
            let pinned = if *id == moved {
                favorite
            } else {
                row.favorited_at > 0
            };
            if pinned && general {
                bail!("고정 프로젝트는 일반 프로젝트보다 위에 있어야 합니다.");
            }
            if !pinned {
                general = true;
            }
            let mut model = row.clone().into_active_model();
            model.sort_order = Set(order as i64);
            if *id == moved {
                let value = if favorite {
                    row.favorited_at.max(now())
                } else {
                    0
                };
                model.favorited_at = Set(value);
                let mut data = row.data.clone();
                data["favoritedAt"] = json!(value);
                model.data = Set(data);
            }
            model.update(&tx).await?;
        }
        tx.commit().await?;
        Ok(())
    }
    pub async fn settings(&self) -> Result<Value> {
        let row = device::Entity::find_by_id("device").one(&self.db).await?;
        let plugin = self.plugin.read().await;
        let mut defaults = default_settings();
        if let Some(language) = plugin["uiLanguage"].as_str() {
            if valid_language(language) {
                defaults["general"]["language"] = json!(language);
            }
        }
        if let Some(direction) = plugin["uiDirection"].as_str() {
            if ["auto", "ltr", "rtl"].contains(&direction) {
                defaults["general"]["direction"] = json!(direction);
            }
        }
        let values = if let Some(row) = &row {
            merge_settings(&defaults, &row.values_json)?
        } else {
            defaults
        };
        Ok(json!({"revision":row.map(|r|r.revision).unwrap_or(0),"values":values}))
    }
    pub async fn write_settings(&self, patch: &Value, initialize: bool) -> Result<Value> {
        let plugin = self.plugin.read().await;
        let mut defaults = default_settings();
        if let Some(language) = plugin["uiLanguage"].as_str() {
            if valid_language(language) {
                defaults["general"]["language"] = json!(language);
            }
        }
        if let Some(direction) = plugin["uiDirection"].as_str() {
            if ["auto", "ltr", "rtl"].contains(&direction) {
                defaults["general"]["direction"] = json!(direction);
            }
        }
        drop(plugin);
        let tx = self.db.begin().await?;
        let row = device::Entity::find_by_id("device").one(&tx).await?;
        let current = if let Some(row) = &row {
            merge_settings(&defaults, &row.values_json)?
        } else {
            defaults
        };
        let revision = row.as_ref().map(|r| r.revision).unwrap_or(0);
        if initialize && revision > 0 {
            tx.commit().await?;
            return Ok(json!({"revision":revision,"values":current}));
        }
        let values = merge_settings(&current, patch)?;
        let revision = revision + 1;
        let model = device::ActiveModel {
            id: Set("device".into()),
            revision: Set(revision),
            values_json: Set(values.clone()),
        };
        if row.is_some() {
            model.update(&tx).await?;
        } else {
            model.insert(&tx).await?;
        }
        tx.commit().await?;
        Ok(json!({"revision":revision,"values":values}))
    }
    pub async fn workspace(&self) -> Result<Option<workspace::Model>> {
        Ok(workspace::Entity::find_by_id("desktop")
            .one(&self.db)
            .await?)
    }
    pub async fn save_workspace(&self, project_id: i64, session_id: Option<String>) -> Result<()> {
        let model = workspace::ActiveModel {
            id: Set("desktop".into()),
            project_id: Set(Some(project_id)),
            session_id: Set(session_id),
        };
        if self.workspace().await?.is_some() {
            model.update(&self.db).await?;
        } else {
            model.insert(&self.db).await?;
        }
        Ok(())
    }
    pub async fn members(&self) -> Result<Value> {
        let selected = selection::Entity::find_by_id("desktop")
            .one(&self.db)
            .await?
            .and_then(|r| r.active_account_id);
        let rows = member::Entity::find()
            .order_by_desc(member::Column::LastSelected)
            .all(&self.db)
            .await?;
        Ok(
            json!({"activeAccountId":selected,"accounts":rows.into_iter().map(|r|json!({"id":r.id,"email":r.email,"name":r.name,"avatarUrl":r.avatar_url})).collect::<Vec<_>>()}),
        )
    }
    pub async fn select_member(&self, id: Option<String>) -> Result<()> {
        if let Some(id) = &id {
            let row = member::Entity::find_by_id(id)
                .one(&self.db)
                .await?
                .context("Member account is not registered.")?;
            let latest = member::Entity::find()
                .order_by_desc(member::Column::LastSelected)
                .one(&self.db)
                .await?
                .map(|r| r.last_selected)
                .unwrap_or(0);
            let mut model = row.into_active_model();
            model.last_selected = Set(latest + 1);
            model.update(&self.db).await?;
        }
        let model = selection::ActiveModel {
            id: Set("desktop".into()),
            active_account_id: Set(id),
        };
        if selection::Entity::find_by_id("desktop")
            .one(&self.db)
            .await?
            .is_some()
        {
            model.update(&self.db).await?;
        } else {
            model.insert(&self.db).await?;
        }
        Ok(())
    }
    pub async fn add_member(&self, profile: &Value) -> Result<()> {
        let id = profile["id"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .context("A server member ID and email are required.")?;
        let email = profile["email"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .context("A server member ID and email are required.")?;
        for key in ["name", "avatarUrl"] {
            if !profile[key].is_null() && !profile[key].is_string() {
                bail!("Invalid member {key}.");
            }
        }
        let model = member::ActiveModel {
            id: Set(id.into()),
            email: Set(email.into()),
            name: Set(profile["name"].as_str().map(str::to_owned)),
            avatar_url: Set(profile["avatarUrl"].as_str().map(str::to_owned)),
            last_selected: Set(0),
        };
        if member::Entity::find_by_id(id)
            .one(&self.db)
            .await?
            .is_some()
        {
            model.update(&self.db).await?;
        } else {
            model.insert(&self.db).await?;
        }
        self.select_member(Some(id.into())).await
    }
    pub async fn remove_member(&self, id: &str) -> Result<()> {
        let current = self.members().await?;
        member::Entity::delete_by_id(id).exec(&self.db).await?;
        if current["activeAccountId"].as_str() == Some(id) {
            let next = current["accounts"]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| r["id"] != id)
                .and_then(|r| r["id"].as_str())
                .map(str::to_owned);
            self.select_member(next).await?;
        }
        Ok(())
    }
    pub async fn sessions(&self) -> Result<Vec<session::Model>> {
        Ok(session::Entity::find().all(&self.db).await?)
    }
}

pub fn project_json(row: &project::Model) -> Value {
    let mut value = json!({"path":row.path,"alias":row.alias,"description":row.description,"favoritedAt":row.favorited_at,"hiddenAt":row.hidden_at,"createdAt":row.created_at,"lastModified":row.last_modified,"sessionCount":row.session_count});
    merge_object(&mut value, &row.data);
    value["id"] = json!(row.id);
    value["projectId"] = json!(row.project_id);
    value["sessionsExpanded"] = json!(row.sessions_expanded);
    value["sortOrder"] = json!(row.sort_order);
    value
}
pub fn merge_object(value: &mut Value, patch: &Value) {
    if let (Some(value), Some(patch)) = (value.as_object_mut(), patch.as_object()) {
        value.extend(patch.clone());
    }
}
pub fn validate_hierarchy(rows: &[project::Model]) -> Result<()> {
    for row in rows {
        let mut seen = HashSet::from([row.id]);
        let mut parent = row.project_id;
        while let Some(id) = parent {
            let p = rows
                .iter()
                .find(|r| r.id == id)
                .context("부모 프로젝트가 존재하지 않습니다.")?;
            if !seen.insert(id) {
                bail!("프로젝트 소속 관계가 순환할 수 없습니다.");
            }
            parent = p.project_id;
        }
    }
    Ok(())
}
pub fn default_settings() -> Value {
    json!({"general":{"language":"english","direction":"auto"},"clock":{"display":"date-time","hourCycle":"12","seconds":false,"weekday":true,"dateFormat":"long","timeZone":""},"sidebar":{"width":224,"collapsed":false},"sidebarSections":{"favorites":true,"activeSessions":true,"projects":true}})
}
fn valid_language(s: &str) -> bool {
    [
        "english",
        "korean",
        "japanese",
        "chinese",
        "chinese-traditional",
        "spanish",
        "french",
        "german",
        "portuguese",
        "russian",
        "persian",
        "arabic",
    ]
    .contains(&s)
}
pub fn merge_settings(current: &Value, patch: &Value) -> Result<Value> {
    let fields = patch.as_object().context("Invalid settings patch")?;
    let mut next = current.clone();
    for (group, fields) in fields {
        if !["general", "clock", "sidebar", "sidebarSections"].contains(&group.as_str()) {
            bail!("Invalid settings group");
        }
        for (key, value) in fields.as_object().context("Invalid settings group")? {
            let valid = match (group.as_str(), key.as_str()) {
                ("general", "language") => value.as_str().is_some_and(valid_language),
                ("general", "direction") => value
                    .as_str()
                    .is_some_and(|v| ["auto", "ltr", "rtl"].contains(&v)),
                ("clock", "display") => value
                    .as_str()
                    .is_some_and(|v| ["time", "date-time"].contains(&v)),
                ("clock", "hourCycle") => value.as_str().is_some_and(|v| ["12", "24"].contains(&v)),
                ("clock", "dateFormat") => value
                    .as_str()
                    .is_some_and(|v| ["long", "short"].contains(&v)),
                ("clock", "timeZone") => value
                    .as_str()
                    .is_some_and(|v| v.is_empty() || v.parse::<chrono_tz::Tz>().is_ok()),
                ("clock", "seconds" | "weekday")
                | ("sidebar", "collapsed")
                | ("sidebarSections", "favorites" | "activeSessions" | "projects") => {
                    value.is_boolean()
                }
                ("sidebar", "width") => {
                    value.as_f64().is_some_and(|v| (196.0..=480.0).contains(&v))
                }
                _ => false,
            };
            if !valid {
                bail!("Invalid setting: {group}.{key}");
            }
            next[group][key] = value.clone();
        }
    }
    Ok(next)
}

#[cfg(test)]
mod path_tests {
    use super::*;
    struct Scratch(PathBuf);
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    #[tokio::test]
    async fn sqlite_preserves_the_exact_data_directory_including_uri_characters() {
        let scratch = Scratch(std::env::temp_dir().join(format!(
            "swttch-database-uri-{}",
            crate::util::random_hex(8)
        )));
        let home = scratch.0.join(if cfg!(windows) {
            "한국 #% data"
        } else {
            "한국 #%? data"
        });
        let first = Store::open(home.clone())
            .await
            .expect("open the requested data directory");
        first
            .write_settings(&json!({"clock":{"seconds":true}}), false)
            .await
            .unwrap();
        assert!(
            home.join("desktop.sqlite").is_file(),
            "the database must stay in the exact requested directory"
        );
        first.db.close().await.unwrap();
        let second = Store::open(home.clone()).await.unwrap();
        assert_eq!(
            second.settings().await.unwrap()["values"]["clock"]["seconds"],
            true
        );
        second.db.close().await.unwrap();
    }
}
