use crate::{
    service::{Client, Service},
    util::session_url,
};
use futures_util::{future::BoxFuture, FutureExt};
use serde_json::{json, Value};
use std::sync::Arc;
pub fn restore<'a>(
    service: &'a Arc<Service>,
    node: Value,
    client: &'a mut Client,
) -> BoxFuture<'a, Value> {
    async move {
        let mut node = node;
        if node["kind"] == "split" {
            let children = node["children"].as_array().cloned().unwrap_or_default();
            let mut restored = vec![];
            for child in children {
                restored.push(restore(service, child, client).await);
            }
            node["children"] = json!(restored);
            return node;
        }
        let projects = service.store.projects().await.unwrap_or_default();
        let mut tabs = vec![];
        for mut tab in node["tabs"].as_array().cloned().unwrap_or_default() {
            let project = projects
                .iter()
                .find(|p| p["id"] == tab["projectId"] && p["hiddenAt"] == 0);
            tab["projectPath"] = project.map(|p| p["path"].clone()).unwrap_or(json!(""));
            tab["url"] = json!("");
            let result = async {
                let path = project
                    .and_then(|p| p["path"].as_str())
                    .filter(|path| std::path::Path::new(path).is_dir())
                    .ok_or_else(|| anyhow::anyhow!("프로젝트 폴더를 찾을 수 없습니다."))?;
                if tab["kind"] == "terminal" {
                    let id = tab["id"].as_str().unwrap_or("");
                    let existing = client
                        .restored_terminals
                        .get(id)
                        .and_then(|tid| service.terminals.get(tid, &client.csrf));
                    let terminal = match existing {
                        Some(terminal) => terminal,
                        None => service.terminals.create(&client.csrf, project.unwrap())?,
                    };
                    let terminal_id = terminal["id"].as_str().unwrap().to_owned();
                    client
                        .restored_terminals
                        .insert(id.into(), terminal_id.clone());
                    tab["terminalId"] = json!(terminal_id);
                } else {
                    let pair = service.backend.pair().await?;
                    tab["url"] = json!(session_url(
                        path,
                        tab["sessionId"].as_str().filter(|s| !s.is_empty()),
                        &pair,
                        service.backend.target_port
                    )?);
                }
                Ok::<_, anyhow::Error>(())
            }
            .await;
            if let Err(error) = result {
                tab["restoreError"] = json!(error.to_string());
            }
            tabs.push(tab);
        }
        node["tabs"] = json!(tabs);
        node
    }
    .boxed()
}
