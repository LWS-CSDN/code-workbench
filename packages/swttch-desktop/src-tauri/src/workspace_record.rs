use crate::util::atomic_write;
use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::{collections::HashSet, path::Path};

fn identifier(value: &Value, ids: &mut HashSet<String>) -> Result<()> {
    let id = value
        .as_str()
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 128
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        .context("Invalid workspace identifier")?;
    if !ids.insert(id.into()) {
        bail!("Invalid workspace identifier");
    }
    Ok(())
}
fn text(value: &Value, limit: usize) -> bool {
    value.as_str().is_some_and(|s| s.chars().count() <= limit)
}
fn node(
    value: &Value,
    depth: usize,
    count: &mut usize,
    ids: &mut HashSet<String>,
    panels: &mut HashSet<String>,
    tabs: &mut HashSet<String>,
) -> Result<Value> {
    *count += 1;
    if depth > 32 || *count > 255 {
        bail!("Invalid workspace tree");
    }
    identifier(&value["id"], ids)?;
    if value["kind"] == "split" {
        let children = value["children"]
            .as_array()
            .filter(|c| c.len() == 2)
            .context("Invalid workspace split")?;
        if !["columns", "rows"].contains(&value["direction"].as_str().unwrap_or(""))
            || !value["ratio"]
                .as_f64()
                .is_some_and(|r| (0.15..=0.85).contains(&r))
        {
            bail!("Invalid workspace split");
        }
        let children = children
            .iter()
            .map(|n| node(n, depth + 1, count, ids, panels, tabs))
            .collect::<Result<Vec<_>>>()?;
        return Ok(
            json!({"kind":"split","id":value["id"],"direction":value["direction"],"ratio":value["ratio"],"children":children}),
        );
    }
    if value["kind"] != "panel" {
        bail!("Invalid workspace panel");
    }
    panels.insert(value["id"].as_str().unwrap().into());
    let entries = value["tabs"]
        .as_array()
        .filter(|t| t.len() <= 64)
        .context("Invalid workspace panel")?;
    let mut clean = vec![];
    let mut local = HashSet::new();
    for tab in entries {
        identifier(&tab["id"], ids)?;
        let id = tab["id"].as_str().unwrap().to_owned();
        tabs.insert(id.clone());
        local.insert(id);
        let kind = tab["kind"].as_str().unwrap_or("chat");
        if !["chat", "terminal"].contains(&kind)
            || tab["projectId"].as_i64().is_none_or(|id| id <= 0)
            || !text(&tab["title"], 512)
            || !text(&tab["sessionId"], 128)
            || tab["sessionId"]
                .as_str()
                .is_some_and(|s| !s.is_empty() && !crate::util::valid_session_id(s))
            || tab.get("customTitle").is_some_and(|v| !text(v, 512))
        {
            bail!("Invalid workspace tab");
        }
        let mut row = json!({"id":tab["id"],"kind":kind,"projectId":tab["projectId"],"sessionId":tab["sessionId"],"title":tab["title"]});
        if let Some(title) = tab.get("customTitle") {
            row["customTitle"] = title.clone();
        }
        clean.push(row);
    }
    if !value["activeTabId"].is_null()
        && !value["activeTabId"]
            .as_str()
            .is_some_and(|s| local.contains(s))
    {
        bail!("Invalid selected tab");
    }
    if !entries.is_empty() && value["activeTabId"].is_null() {
        bail!("Missing selected tab");
    }
    let history = value["focusHistory"]
        .as_array()
        .filter(|h| {
            h.len() <= 64
                && h.iter()
                    .all(|id| id.as_str().is_some_and(|id| local.contains(id)))
        })
        .context("Invalid panel focus history")?;
    Ok(
        json!({"kind":"panel","id":value["id"],"activeTabId":value["activeTabId"],"focusHistory":history,"tabs":clean}),
    )
}
pub fn validate(value: &Value) -> Result<Value> {
    if value["version"] != 1 {
        bail!("Unsupported workspace record version");
    }
    let (mut count, mut ids, mut panels, mut tabs) =
        (0, HashSet::new(), HashSet::new(), HashSet::new());
    let layout = node(
        &value["layout"],
        0,
        &mut count,
        &mut ids,
        &mut panels,
        &mut tabs,
    )?;
    if !value["activePanel"]
        .as_str()
        .is_some_and(|s| panels.contains(s))
        || !value["focusHistory"].as_array().is_some_and(|h| {
            h.len() <= ids.len()
                && h.iter()
                    .all(|id| id.as_str().is_some_and(|id| tabs.contains(id)))
        })
    {
        bail!("Invalid workspace focus");
    }
    if tabs.len() > 64 {
        bail!("Too many workspace tabs");
    }
    Ok(
        json!({"version":1,"layout":layout,"activePanel":value["activePanel"],"focusHistory":value["focusHistory"]}),
    )
}
fn load(path: &Path) -> Result<Option<Value>> {
    if !path.exists() {
        return Ok(None);
    }
    let value: Value = serde_json::from_slice(&std::fs::read(path)?)?;
    if value["revision"].as_i64().is_none_or(|r| r < 1) {
        bail!("Invalid workspace revision");
    }
    let mut clean = validate(&value)?;
    clean["revision"] = value["revision"].clone();
    Ok(Some(clean))
}
pub fn read(home: &Path) -> Result<Value> {
    let latest = load(&home.join("workspace.json"));
    match latest {
        Ok(Some(value)) => Ok(value),
        Ok(None) => Ok(load(&home.join("workspace.json.bak"))?.unwrap_or(Value::Null)),
        Err(error) => match load(&home.join("workspace.json.bak"))? {
            Some(value) => Ok(value),
            None => Err(error),
        },
    }
}
pub fn write(home: &Path, value: &Value, revision: i64) -> Result<Value> {
    let mut clean = validate(value)?;
    let previous = read(home)?;
    if revision != previous["revision"].as_i64().unwrap_or(0) {
        bail!("Workspace revision conflict. Reload before editing this workspace.");
    }
    clean["revision"] = json!(revision + 1);
    if !previous.is_null() {
        atomic_write(
            &home.join("workspace.json.bak"),
            &serde_json::to_vec(&previous)?,
        )?;
    }
    atomic_write(&home.join("workspace.json"), &serde_json::to_vec(&clean)?)?;
    Ok(clean)
}
