use crate::entities::project;
use anyhow::{bail, Result};
use sea_orm::{
    sea_query::{Alias, Asterisk, Expr, Query},
    ConnectionTrait, DatabaseConnection, DbBackend, EntityTrait, Statement, TransactionTrait,
};
use serde_json::Value;
use std::collections::HashSet;

async fn columns(db: &impl ConnectionTrait, table: &str) -> Result<HashSet<String>> {
    let rows = db
        .query_all(Statement::from_string(
            DbBackend::Sqlite,
            format!("PRAGMA table_info({table})"),
        ))
        .await?;
    Ok(rows
        .into_iter()
        .map(|row| row.try_get("", "name"))
        .collect::<Result<HashSet<String>, _>>()?)
}
const PROJECT_SCHEMA: &str = "(id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL UNIQUE, opened_at INTEGER NOT NULL, session_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0, last_modified INTEGER NOT NULL DEFAULT 0, favorited_at INTEGER NOT NULL DEFAULT 0, hidden_at INTEGER NOT NULL DEFAULT 0, alias TEXT, description TEXT, data TEXT NOT NULL DEFAULT '{}', project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL, sessions_expanded INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0)";
pub async fn migrate(db: &DatabaseConnection) -> Result<()> {
    db.execute_unprepared("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=OFF;")
        .await?;
    let version: i64 = db
        .query_one(Statement::from_string(
            DbBackend::Sqlite,
            "PRAGMA user_version".to_owned(),
        ))
        .await?
        .unwrap()
        .try_get("", "user_version")?;
    if version > 12 {
        bail!("이 앱보다 새로운 데이터베이스입니다. 앱을 업데이트해 주세요.");
    }
    let tx = db.begin().await?;
    tx.execute_unprepared(&format!(
        "CREATE TABLE IF NOT EXISTS projects {PROJECT_SCHEMA}"
    ))
    .await?;
    let existing = columns(&tx, "projects").await?;
    for (name, ty) in [
        ("data", "TEXT NOT NULL DEFAULT '{}'"),
        ("session_count", "INTEGER NOT NULL DEFAULT 0"),
        ("created_at", "INTEGER NOT NULL DEFAULT 0"),
        ("last_modified", "INTEGER NOT NULL DEFAULT 0"),
        ("favorited_at", "INTEGER NOT NULL DEFAULT 0"),
        ("hidden_at", "INTEGER NOT NULL DEFAULT 0"),
        ("alias", "TEXT"),
        ("description", "TEXT"),
        ("id", "INTEGER"),
        (
            "project_id",
            "INTEGER REFERENCES projects(id) ON DELETE SET NULL",
        ),
        ("sessions_expanded", "INTEGER NOT NULL DEFAULT 0"),
        ("sort_order", "INTEGER NOT NULL DEFAULT 0"),
    ] {
        if !existing.contains(name) {
            tx.execute_unprepared(&format!("ALTER TABLE projects ADD COLUMN {name} {ty}"))
                .await?;
        }
    }
    if version < 4 {
        let select = Query::select()
            .column(Asterisk)
            .from(Alias::new("projects"))
            .to_owned();
        let rows = tx.query_all(DbBackend::Sqlite.build(&select)).await?;
        let data = rows
            .iter()
            .map(|row| {
                let text: String = row.try_get("", "data")?;
                Ok(serde_json::from_str::<Value>(&text)?)
            })
            .collect::<Result<Vec<_>>>()?;
        let mut next = data
            .iter()
            .filter_map(|row| row["id"].as_i64())
            .max()
            .unwrap_or(0)
            + 1;
        for (row, data) in rows.iter().zip(data) {
            let path: String = row.try_get("", "path")?;
            let opened: i64 = row.try_get("", "opened_at")?;
            let id = data["id"].as_i64().unwrap_or_else(|| {
                let id = next;
                next += 1;
                id
            });
            let mut query = Query::update()
                .table(Alias::new("projects"))
                .value(Alias::new("id"), id)
                .and_where(Expr::col(Alias::new("path")).eq(path))
                .to_owned();
            if version < 3 {
                for (field, key, default) in [
                    ("session_count", "sessionCount", 0),
                    ("created_at", "createdAt", opened),
                    ("last_modified", "lastModified", opened),
                    ("favorited_at", "favoritedAt", 0),
                    ("hidden_at", "hiddenAt", 0),
                ] {
                    query.value(Alias::new(field), data[key].as_i64().unwrap_or(default));
                }
                for key in ["alias", "description"] {
                    query.value(Alias::new(key), data[key].as_str().map(str::to_owned));
                }
            }
            tx.execute(DbBackend::Sqlite.build(&query)).await?;
        }
        tx.execute_unprepared(&format!("CREATE TABLE projects_v4 {PROJECT_SCHEMA}; INSERT INTO projects_v4 SELECT id,path,opened_at,session_count,created_at,last_modified,favorited_at,hidden_at,alias,description,data,project_id,sessions_expanded,sort_order FROM projects; DROP TABLE projects; ALTER TABLE projects_v4 RENAME TO projects;")).await?;
    }
    if version < 5 {
        let rows = project::Entity::find().all(&tx).await?;
        let mut relations = rows
            .iter()
            .map(|row| (row.id, row.data["projectId"].as_i64(), row.path.clone()))
            .collect::<Vec<_>>();
        for row in &mut relations {
            if row.1.is_none() {
                row.1 = rows
                    .iter()
                    .filter(|p| {
                        p.id != row.0
                            && std::path::Path::new(&row.2).starts_with(&p.path)
                            && row.2 != p.path
                    })
                    .max_by_key(|p| p.path.len())
                    .map(|p| p.id);
            }
        }
        for row in &relations {
            let mut parent = row.1;
            let mut seen = HashSet::from([row.0]);
            while let Some(id) = parent {
                if !seen.insert(id) {
                    bail!("프로젝트 소속 관계가 순환할 수 없습니다.");
                }
                parent = relations
                    .iter()
                    .find(|p| p.0 == id)
                    .ok_or_else(|| anyhow::anyhow!("부모 프로젝트가 존재하지 않습니다."))?
                    .1;
            }
            let query = Query::update()
                .table(Alias::new("projects"))
                .value(Alias::new("project_id"), row.1)
                .and_where(Expr::col(Alias::new("id")).eq(row.0))
                .to_owned();
            tx.execute(DbBackend::Sqlite.build(&query)).await?;
        }
    }
    if version < 7 {
        tx.execute_unprepared("CREATE TABLE sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL UNIQUE, project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL, src TEXT, title TEXT, custom_title TEXT, alias TEXT, created_at TEXT, last_timestamp TEXT, is_open INTEGER NOT NULL DEFAULT 0, activity TEXT NOT NULL DEFAULT 'idle', activity_updated_at INTEGER NOT NULL DEFAULT 0, source_synced_at INTEGER NOT NULL DEFAULT 0, source_mtime INTEGER, source_size INTEGER, data TEXT NOT NULL DEFAULT '{}'); CREATE INDEX sessions_project_time ON sessions(project_id,last_timestamp); CREATE INDEX sessions_open_activity ON sessions(is_open,activity);").await?;
    }
    if version < 8 {
        tx.execute_unprepared("ALTER TABLE sessions ADD COLUMN favorited_at INTEGER NOT NULL DEFAULT 0; CREATE INDEX sessions_favorited ON sessions(favorited_at);").await?;
    }
    if version < 9 {
        let mut rows = project::Entity::find().all(&tx).await?;
        rows.sort_by(|a, b| {
            (b.favorited_at > 0)
                .cmp(&(a.favorited_at > 0))
                .then(b.last_modified.total_cmp(&a.last_modified))
                .then(a.id.cmp(&b.id))
        });
        for (order, row) in rows.iter().enumerate() {
            let query = Query::update()
                .table(Alias::new("projects"))
                .value(Alias::new("sort_order"), order as i64)
                .and_where(Expr::col(Alias::new("id")).eq(row.id))
                .to_owned();
            tx.execute(DbBackend::Sqlite.build(&query)).await?;
        }
    }
    tx.execute_unprepared("CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY,project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,session_id TEXT); CREATE TABLE IF NOT EXISTS device_settings (id TEXT PRIMARY KEY,revision INTEGER NOT NULL,values_json TEXT NOT NULL); CREATE TABLE IF NOT EXISTS member_accounts (id TEXT PRIMARY KEY,email TEXT NOT NULL,name TEXT,avatar_url TEXT,last_selected INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS member_account_selection (id TEXT PRIMARY KEY,active_account_id TEXT REFERENCES member_accounts(id) ON DELETE SET NULL); PRAGMA user_version=12;").await?;
    tx.commit().await?;
    db.execute_unprepared("PRAGMA foreign_keys=ON").await?;
    if !db
        .query_all(Statement::from_string(
            DbBackend::Sqlite,
            "PRAGMA foreign_key_check".to_owned(),
        ))
        .await?
        .is_empty()
    {
        bail!("프로젝트 관계의 외래키가 올바르지 않습니다.");
    }
    Ok(())
}
