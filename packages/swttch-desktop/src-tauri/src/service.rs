use crate::{backend::Backend, member_auth::MemberAuth, store::Store};
use anyhow::Result;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, path::PathBuf, sync::Arc};
use tokio::sync::{broadcast, Mutex, RwLock};

#[derive(Clone)]
pub struct Client {
    pub id: String,
    pub csrf: String,
    pub persist: bool,
    pub project: Option<String>,
    pub chat_url: Option<String>,
    pub restored_terminals: HashMap<String, String>,
}
pub struct Service {
    pub store: Store,
    pub backend: Arc<Backend>,
    pub members: MemberAuth,
    pub clients: Mutex<HashMap<String, Client>>,
    pub events: broadcast::Sender<()>,
    pub activity: RwLock<Value>,
    pub revisions: Mutex<[u64; 3]>,
    pub workspace_lock: Mutex<()>,
    pub folder_dialog: Mutex<()>,
    pub settings: crate::settings_api::SettingsState,
    pub terminals: crate::terminal::Terminals,
    pub shutdown: tokio::sync::watch::Sender<bool>,
    pub events_started: std::sync::atomic::AtomicBool,
    pub usage: crate::provider_usage::ProviderUsage,
    pub diagnostics: crate::diagnostics::Diagnostics,
}
impl Service {
    pub async fn open() -> Result<Arc<Self>> {
        let home = std::env::var_os("SWTTCH_DESKTOP_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| dirs::home_dir().unwrap().join(".swttch"));
        let plugin_home = std::env::var_os("SWTTCH_PLUGIN_HOME")
            .or_else(|| std::env::var_os("XDG_CONFIG_HOME"))
            .map(PathBuf::from)
            .unwrap_or_else(|| dirs::home_dir().unwrap().join(".claude-code-gui"));
        let store = Store::open(home).await?;
        let backend = Backend::new(store.home.clone(), &plugin_home)?;
        let members = MemberAuth::open(store.clone(), plugin_home)?;
        let diagnostics = crate::diagnostics::Diagnostics::new(&store.home);
        let (events, _) = broadcast::channel(256);
        let (shutdown, _) = tokio::sync::watch::channel(false);
        Ok(Arc::new(Self {
            store,
            backend,
            members,
            clients: Mutex::new(HashMap::new()),
            events,
            activity: RwLock::new(json!({"open":[],"activity":{}})),
            revisions: Mutex::new([0, 0, 0]),
            workspace_lock: Mutex::new(()),
            folder_dialog: Mutex::new(()),
            settings: crate::settings_api::SettingsState::default(),
            terminals: crate::terminal::Terminals::default(),
            shutdown,
            events_started: std::sync::atomic::AtomicBool::new(false),
            usage: crate::provider_usage::ProviderUsage::new(),
            diagnostics,
        }))
    }
    pub async fn start(self: &Arc<Self>) {
        self.terminals.start_cleanup();
        // Stage periodic plugin updates; active sessions keep their current backend until restart.
        let weak = Arc::downgrade(self);
        let mut shutdown = self.shutdown.subscribe();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = shutdown.changed() => break,
                    _ = tokio::time::sleep(std::time::Duration::from_secs(6 * 60 * 60)) => {}
                }
                let Some(service) = weak.upgrade() else {
                    break;
                };
                let Some(runtime) = std::env::var_os("SWTTCH_RUNTIME_DIR").map(PathBuf::from)
                else {
                    continue;
                };
                let webview = std::env::var_os("SWTTCH_WEBVIEW_DIR")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| runtime.join("webview"));
                let _ = crate::runtime_update::resolve(&service.store.home, runtime, webview).await;
            }
        });
        let service = self.clone();
        tokio::spawn(async move {
            let _ = service.restart().await;
        });
        let service = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut revision = -1;
            loop {
                tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                let Some(service) = service.upgrade() else {
                    break;
                };
                if *service.shutdown.borrow() {
                    break;
                }
                if let Ok(settings) = service.store.settings().await {
                    let next = settings["revision"].as_i64().unwrap_or(0);
                    if next != revision {
                        revision = next;
                        service.broadcast();
                    }
                }
            }
        });
    }
    pub async fn restart(self: &Arc<Self>) -> Result<()> {
        let mut shutdown = self.shutdown.subscribe();
        if *shutdown.borrow() {
            anyhow::bail!("Desktop service is shutting down");
        }
        let result = tokio::select! {
            result = self.backend.start() => result,
            _ = shutdown.changed() => Err(anyhow::anyhow!("Desktop service is shutting down")),
        };
        if result.is_ok() {
            if let Ok(settings) = self
                .backend
                .rpc("GET_SETTINGS", json!({"scope":"global"}), 15000)
                .await
            {
                *self.store.plugin.write().await = settings["settings"].clone();
            }
            if !self
                .events_started
                .swap(true, std::sync::atomic::Ordering::SeqCst)
            {
                let service = self.clone();
                tokio::spawn(async move {
                    crate::backend_events::subscribe(service).await;
                });
            }
        }
        self.broadcast();
        result
    }
    pub async fn stop(&self) {
        self.shutdown.send_replace(true);
        self.terminals.stop();
        self.backend.stop().await;
    }
    pub fn broadcast(&self) {
        let _ = self.events.send(());
    }
    pub async fn state(&self, client: &Client) -> Result<Value> {
        let (ready, message) = self.backend.status().await;
        let projects = self.store.projects().await?;
        let recent = crate::entities::project::Entity::find()
            .filter(crate::entities::project::Column::OpenedAt.gt(0))
            .order_by_desc(crate::entities::project::Column::OpenedAt)
            .limit(5)
            .all(&self.store.db)
            .await?
            .iter()
            .map(|r| r.path.clone())
            .collect::<Vec<_>>();
        let revisions = *self.revisions.lock().await;
        Ok(
            json!({"settings":self.store.settings().await?,"workspaceLayoutVersion":1,"phase":if ready {if client.project.is_some(){"chat"}else{"ready"}}else{"error"},"message":message,"project":client.project,"chatUrl":if ready{client.chat_url.clone()}else{None},"recent":recent,"projects":projects,"sessionActivity":self.activity.read().await.clone(),"sessionsRevision":revisions[0],"activityRevision":revisions[1],"accountsRevision":revisions[2],"backendId":hex::encode(Sha256::digest(self.backend.token.as_bytes()))}),
        )
    }
}
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
