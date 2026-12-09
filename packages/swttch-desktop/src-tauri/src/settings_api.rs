use crate::{
    api::{body, csrf, fail, method, reply, ApiError},
    service::{Client, Service},
};
use axum::{
    extract::Request,
    http::{Method, StatusCode},
    response::Response,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, LazyLock},
};
use tokio::sync::Mutex;

static CATALOG: LazyLock<Vec<Value>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../catalogs/chat-settings.json"))
        .expect("Valid generated chat catalog")
});
static VOICES: LazyLock<Vec<Value>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../catalogs/read-aloud.json"))
        .expect("Valid generated voice catalog")
});
#[derive(Default)]
pub struct SettingsState {
    pub chat: Mutex<()>,
    pub device: Mutex<()>,
    pub title_preference: Mutex<Option<bool>>,
    pub title_task: Mutex<Option<tokio::task::JoinHandle<()>>>,
    pub tunnel: Mutex<Value>,
}
pub fn handles(path: &str) -> bool {
    [
        "/desktop-api/chat-settings",
        "/desktop-api/providers/",
        "/desktop-api/settings-packages/",
        "/desktop-api/tunnel",
    ]
    .iter()
    .any(|p| path.starts_with(p))
        || [
            "/desktop-api/accounts",
            "/desktop-api/active-account",
            "/desktop-api/account-views",
            "/desktop-api/settings-views",
            "/desktop-api/usage-report",
            "/desktop-api/usage-report-refreshes",
        ]
        .contains(&path)
}
async fn rpc(service: &Service, kind: &str, payload: Value) -> Result<Value, ApiError> {
    let result = service
        .backend
        .rpc(kind, payload, 15000)
        .await
        .map_err(|e| ApiError::new(502, e.to_string()))?;
    if result["status"] != "ok" {
        return Err(fail(
            502,
            result["error"]
                .as_str()
                .unwrap_or("Backend request failed."),
        ));
    }
    Ok(result)
}
async fn chat_read(service: &Arc<Service>) -> Result<Value, ApiError> {
    let result = rpc(service, "GET_SETTINGS", json!({"scope":"global"})).await?;
    if !result["settings"].is_object() {
        return Err(fail(502, "Could not read chat settings."));
    }
    service.diagnostics.configure(&result["settings"]);
    let preference = result["settings"]["sessionTitleFromLastPrompt"] != false;
    let mut previous = service.settings.title_preference.lock().await;
    let changed = *previous != Some(preference);
    *previous = Some(preference);
    drop(previous);
    if changed {
        let refresh_service = service.clone();
        let task = tokio::spawn(async move {
            if let Ok(rows) = refresh_service.store.sessions().await {
                for row in rows {
                    let _ = crate::session_sync::sync(&refresh_service, &row.uid).await;
                }
                refresh_service.revisions.lock().await[0] += 1;
                refresh_service.broadcast();
            }
        });
        *service.settings.title_task.lock().await = Some(task);
    }
    Ok(result)
}
fn shortcut_conflict(settings: &Value) -> bool {
    let legacy = settings["useCtrlEnterToSend"] == true;
    let send = settings["composerSendShortcut"]
        .as_str()
        .filter(|s| ["enter", "modEnter", "custom"].contains(s))
        .unwrap_or(if legacy { "modEnter" } else { "enter" });
    let newline = settings["composerNewlineShortcut"]
        .as_str()
        .filter(|s| ["shiftEnter", "enter", "custom"].contains(s))
        .unwrap_or(if legacy { "enter" } else { "shiftEnter" });
    let send = match send {
        "enter" => vec!["Enter"],
        "modEnter" => vec!["Ctrl+Enter", "Meta+Enter"],
        _ => settings["composerSendShortcutCustom"]
            .as_str()
            .filter(|s| !s.is_empty())
            .into_iter()
            .collect(),
    };
    let newline = match newline {
        "enter" => "Enter",
        "shiftEnter" => "Shift+Enter",
        _ => settings["composerNewlineShortcutCustom"]
            .as_str()
            .unwrap_or(""),
    };
    send.contains(&newline)
}
pub async fn dispatch(
    service: Arc<Service>,
    req: Request,
    client: &Client,
    path: &str,
    query: &HashMap<String, String>,
) -> Result<Response, ApiError> {
    let verb = req.method().clone();
    if path == "/desktop-api/chat-settings" {
        method(&req, &["GET", "PATCH"])?;
        if verb == Method::PATCH {
            csrf(&req, client)?;
        }
        let (ready, message) = service.backend.status().await;
        if !ready {
            return Err(ApiError::new(503, message));
        }
        if verb == Method::GET {
            return Ok(reply(200, chat_read(&service).await?));
        }
        let data = body(req, 8192).await?;
        let key = data["key"].as_str().unwrap_or("");
        let spec = CATALOG
            .iter()
            .find(|spec| spec["key"] == key)
            .filter(|_| data.get("value").is_some())
            .ok_or_else(|| fail(400, "Invalid chat setting."))?;
        if spec["deferredPaid"] == true {
            return Err(fail(
                409,
                "This preference is currently read-only in Desktop.",
            ));
        }
        let _lock = service.settings.chat.lock().await;
        let mut value = data["value"].clone();
        let mut parts = key.splitn(2, '.');
        let key = parts.next().unwrap();
        if let Some(entry) = parts.next() {
            let read = chat_read(&service).await?;
            let mut original = if key == "openFilesWithCustom" {
                json!({"path":"","arguments":"%TARGET_PATH%"})
            } else {
                json!({})
            };
            crate::store::merge_object(&mut original, &read["settings"][key]);
            original[entry] = if key == "openFilesWithCustom" && value.is_null() {
                json!("")
            } else {
                value
            };
            value = original;
            if spec["key"] == "voice.readAloudLanguage" {
                let account = rpc(&service, "GET_READ_ALOUD_VOICE_SETTINGS", json!({})).await?;
                let lang = data["value"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .or(account["language"].as_str())
                    .unwrap_or("en");
                let fallback = lang.split('-').next().unwrap();
                let language = VOICES
                    .iter()
                    .find(|r| r["code"] == lang)
                    .or_else(|| VOICES.iter().find(|r| r["code"] == fallback))
                    .unwrap_or(&VOICES[0]);
                let voices = language["voices"].as_array().unwrap();
                let current = value["readAloudVoice"]
                    .as_str()
                    .or(account["voice"].as_str())
                    .unwrap_or("buttery");
                if !voices.iter().any(|v| v["id"] == current) {
                    value["readAloudVoice"] = if voices.iter().any(|v| v["id"] == account["voice"])
                    {
                        Value::Null
                    } else {
                        voices[0]["id"].clone()
                    };
                }
            }
        }
        if key.starts_with("composer") {
            let mut current = chat_read(&service).await?["settings"].clone();
            current[key] = value.clone();
            if shortcut_conflict(&current) {
                return Err(fail(
                    400,
                    "The send and newline shortcuts must be different.",
                ));
            }
        }
        rpc(
            &service,
            "SAVE_SETTINGS",
            json!({"key":key,"value":value,"scope":"global"}),
        )
        .await?;
        let result = chat_read(&service).await?;
        if key == "sessionTitleFromLastPrompt" {
            if let Some(task) = service.settings.title_task.lock().await.take() {
                let _ = task.await;
            }
        }
        return Ok(reply(200, result));
    }
    if path == "/desktop-api/chat-settings/catalog"
        || path == "/desktop-api/chat-settings/sound-previews"
    {
        let preview = path.ends_with("sound-previews");
        method(&req, if preview { &["POST"] } else { &["GET"] })?;
        if preview {
            csrf(&req, client)?;
        }
        let kind = query.get("kind").map(String::as_str).unwrap_or("");
        let kind = match kind {
            "sounds" => "LIST_SYSTEM_SOUNDS",
            "terminals" => "GET_AVAILABLE_TERMINALS",
            "editors" => "GET_AVAILABLE_EDITORS",
            "read-aloud" => "GET_READ_ALOUD_VOICE_SETTINGS",
            "read-aloud-availability" => "GET_READ_ALOUD_AVAILABILITY",
            _ if preview => "PLAY_SYSTEM_SOUND",
            _ => return Err(fail(400, "Invalid catalog.")),
        };
        let payload = if preview {
            let data = body(req, 8192).await?;
            if !data["soundId"].is_string()
                || !data["volumeStep"]
                    .as_i64()
                    .is_some_and(|n| (1..=10).contains(&n))
            {
                return Err(fail(400, "Invalid sound preview."));
            }
            json!({"soundId":data["soundId"],"volumeStep":data["volumeStep"]})
        } else {
            json!({})
        };
        let result = service
            .backend
            .rpc(
                if preview { "PLAY_SYSTEM_SOUND" } else { kind },
                payload,
                15000,
            )
            .await
            .map_err(|error| ApiError::new(502, error.to_string()))?;
        // Editor/terminal catalogs intentionally have no status field in the original protocol.
        if result["status"] == "error" {
            return Err(fail(
                502,
                result["error"]
                    .as_str()
                    .unwrap_or("Could not read catalog."),
            ));
        }
        return Ok(reply(200, result));
    }
    if let Some(package) = path.strip_prefix("/desktop-api/settings-packages/") {
        method(&req, &["GET", "POST", "DELETE"])?;
        if verb != Method::GET {
            csrf(&req, client)?;
        }
        let (ready, message) = service.backend.status().await;
        if !ready {
            return Err(ApiError::new(503, message));
        }
        let kind = match (package, verb.as_str()) {
            ("session-mcp", "GET") => "GET_SESSION_MCP_INFO",
            ("session-mcp", "POST") => "INSTALL_SESSION_MCP",
            ("session-mcp", "DELETE") => "UNINSTALL_SESSION_MCP",
            ("extend-kit", "GET") => "GET_EXTEND_KIT_INFO",
            ("extend-kit", "POST") => "INSTALL_CCB",
            ("extend-kit", "DELETE") => "UNINSTALL_CCB",
            _ => return Err(fail(400, "Invalid settings package operation.")),
        };
        let value = service
            .backend
            .rpc(
                kind,
                if verb == Method::GET {
                    json!({"refresh":query.get("refresh").is_some_and(|v|v=="true")})
                } else {
                    json!({})
                },
                if verb == Method::GET { 15000 } else { 240000 },
            )
            .await
            .map_err(|e| ApiError::new(502, e.to_string()))?;
        if value["status"] != "ok" {
            return Err(fail(
                502,
                value["error"]
                    .as_str()
                    .unwrap_or("Package operation failed."),
            ));
        }
        return Ok(reply(200, value));
    }
    if path.starts_with("/desktop-api/tunnel") {
        let allowed = match path {
            "/desktop-api/tunnel" => vec!["GET", "PUT"],
            "/desktop-api/tunnel/sleep-guard" => vec!["PUT"],
            _ => vec!["POST"],
        };
        method(&req, &allowed)?;
        if verb != Method::GET {
            csrf(&req, client)?;
        }
        let (ready, message) = service.backend.status().await;
        if !ready {
            return Err(ApiError::new(503, message));
        }
        if path.ends_with("pairings") {
            let mut value = rpc(&service, "ISSUE_TUNNEL_PAIRING", json!({})).await?;
            if let (Some(project), Some(pair)) = (&client.project, value["pairUrl"].as_str()) {
                if let Ok(mut url) = url::Url::parse(pair) {
                    url.query_pairs_mut().append_pair("workingDir", project);
                    value["pairUrl"] = json!(url.as_str());
                }
            }
            return Ok(reply(200, value));
        }
        if verb != Method::GET {
            let mut operation = Value::Null;
            let (kind, payload) = if path.ends_with("installation") {
                operation = json!("installing");
                ("INSTALL_CLOUDFLARED", json!({}))
            } else {
                let data = body(req, 8192).await?;
                let enabled = data["enabled"]
                    .as_bool()
                    .ok_or_else(|| fail(400, "enabled must be a boolean"))?;
                if path.ends_with("sleep-guard") {
                    (
                        if enabled {
                            "SLEEP_GUARD_ENABLE"
                        } else {
                            "SLEEP_GUARD_DISABLE"
                        },
                        json!({}),
                    )
                } else {
                    if enabled {
                        operation = json!("connecting");
                    }
                    (
                        if enabled {
                            "TUNNEL_START"
                        } else {
                            "TUNNEL_STOP"
                        },
                        if enabled {
                            json!({"port":service.backend.target_port})
                        } else {
                            json!({})
                        },
                    )
                }
            };
            if !path.ends_with("sleep-guard") {
                *service.settings.tunnel.lock().await = json!({"operation":operation,"event":null});
            }
            if let Err(error) = rpc(&service, kind, payload).await {
                service.settings.tunnel.lock().await["operation"] = Value::Null;
                return Err(error);
            }
        }
        let mut value = rpc(&service, "GET_TUNNEL_STATUS", json!({})).await?;
        let prerequisites = rpc(&service, "GET_TUNNEL_PREREQS", json!({})).await?;
        let mut state = service.settings.tunnel.lock().await;
        if value["tunnel"]["enabled"] == true
            && !value["tunnel"]["url"].is_null()
            && state["operation"] == "connecting"
        {
            state["operation"] = Value::Null;
        }
        value["prerequisites"] = prerequisites;
        value["operation"] = state["operation"].clone();
        value["event"] = state["event"].clone();
        return Ok(reply(200, value));
    }
    if [
        "/desktop-api/usage-report",
        "/desktop-api/usage-report-refreshes",
    ]
    .contains(&path)
    {
        let refresh = path.ends_with("refreshes");
        method(&req, if refresh { &["POST"] } else { &["GET"] })?;
        if refresh {
            csrf(&req, client)?;
        }
        let mut payload = json!({"force":refresh||query.get("force").is_some_and(|v|v=="true")});
        if let Some(project) = &client.project {
            payload["workingDir"] = json!(project);
        }
        return Ok(reply(
            200,
            service
                .backend
                .rpc("GET_USAGE_REPORT", payload, 30000)
                .await
                .map_err(|e| ApiError::new(502, e.to_string()))?,
        ));
    }
    if [
        "/desktop-api/accounts",
        "/desktop-api/active-account",
        "/desktop-api/account-views",
        "/desktop-api/settings-views",
    ]
    .contains(&path)
    {
        method(
            &req,
            if path.ends_with("/accounts") {
                &["GET"]
            } else if path.ends_with("active-account") {
                &["PUT"]
            } else {
                &["POST"]
            },
        )?;
        if verb != Method::GET {
            csrf(&req, client)?;
        }
        if path.ends_with("-views") {
            let data = body(req, 8192).await?;
            let target = if path.ends_with("settings-views") {
                match data["section"].as_str() {
                    Some("privacy") => "/settings/privacy",
                    Some("browser") => "/settings/browser",
                    Some("tunnel") => "/settings/tunnel",
                    Some("account") => "/settings/account",
                    None => "/settings/general",
                    _ => return Err(fail(400, "Invalid settings page.")),
                }
            } else {
                let target = data["path"].as_str().unwrap_or("");
                if !["/switch-account", "/settings/account"].contains(&target) {
                    return Err(fail(400, "계정 화면 경로를 확인해 주세요."));
                }
                target
            };
            let pair = service
                .backend
                .pair()
                .await
                .map_err(|e| ApiError::new(502, e.to_string()))?;
            let mut url = url::Url::parse(&format!("http://localhost{target}")).unwrap();
            url.query_pairs_mut()
                .append_pair(
                    "workingDir",
                    client
                        .project
                        .as_deref()
                        .unwrap_or(dirs::home_dir().unwrap().to_str().unwrap()),
                )
                .append_pair("pair", &pair);
            if path.ends_with("settings-views") {
                url.query_pairs_mut().append_pair("is_desktop", "1");
            }
            return Ok(reply(
                201,
                json!({"url":format!("{}?{}",url.path(),url.query().unwrap_or(""))}),
            ));
        }
        if path.ends_with("active-account") {
            let data = body(req, 8192).await?;
            let id = data["id"]
                .as_str()
                .filter(|s| {
                    s.len() <= 128
                        && s.starts_with("acc-")
                        && s[4..].bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
                })
                .ok_or_else(|| fail(400, "저장된 계정을 선택해 주세요."))?;
            service.usage.prepare_account(id).await.map_err(|_| {
                fail(
                    400,
                    "저장 계정의 인증을 갱신하지 못했습니다. 해당 계정에 다시 로그인해 주세요.",
                )
            })?;
            rpc(&service, "SWITCH_ACCOUNT", json!({"id":id})).await?;
            service.usage.invalidate().await;
            service.revisions.lock().await[2] += 1;
            service.broadcast();
        }
        return Ok(reply(200, rpc(&service, "GET_ACCOUNTS", json!({})).await?));
    }
    if path.starts_with("/desktop-api/providers/claude-code/") {
        let suffix = path.rsplit('/').next().unwrap_or("");
        if suffix == "models" {
            method(&req, &["GET"])?;
            let projects = service.store.projects().await?;
            let selected = query.get("projectId");
            let project = selected.and_then(|id| {
                projects
                    .iter()
                    .find(|p| p["id"].as_i64() == id.parse::<i64>().ok() && p["hiddenAt"] == 0)
            });
            if selected.is_some() && project.is_none() {
                return Err(fail(404, "Project not found."));
            }
            let value = service
                .backend
                .rpc(
                    "GET_CLI_CONFIG",
                    if let Some(project) = project {
                        json!({"workingDir":project["path"]})
                    } else {
                        json!({})
                    },
                    45000,
                )
                .await
                .map_err(|e| ApiError::new(502, e.to_string()))?;
            if value["status"] != "ok" || !value["controlResponse"].is_object() {
                return Err(fail(
                    502,
                    value["error"]
                        .as_str()
                        .unwrap_or("Could not load the Claude Code model catalog."),
                ));
            }
            return Ok(reply(200, value));
        }
        if ["auto-update", "nonessential-traffic"].contains(&suffix) {
            method(&req, &["GET", "PUT"])?;
            if verb == Method::PUT {
                csrf(&req, client)?;
            }
            let key = if suffix == "auto-update" {
                "enabled"
            } else {
                "disabled"
            };
            let payload = if verb == Method::PUT {
                let data = body(req, 8192).await?;
                if !data[key].is_boolean() {
                    return Err(fail(400, &format!("{key} must be a boolean")));
                }
                json!({key:data[key]})
            } else {
                json!({})
            };
            let kind = match (suffix, verb.as_str()) {
                ("auto-update", "PUT") => "SET_CLI_AUTO_UPDATE",
                ("auto-update", _) => "GET_CLI_AUTO_UPDATE",
                (_, "PUT") => "SET_NONESSENTIAL_TRAFFIC",
                _ => "GET_NONESSENTIAL_TRAFFIC",
            };
            return Ok(reply(200, rpc(&service, kind, payload).await?));
        }
        method(&req, &["GET", "PATCH"])?;
        if verb == Method::PATCH {
            csrf(&req, client)?;
        }
        let scope = query.get("scope").map(String::as_str).unwrap_or("");
        if !["global", "project"].contains(&scope) {
            return Err(fail(400, "Choose a settings scope."));
        }
        let project_id = query.get("projectId");
        if scope == "project" && project_id.is_none() {
            return Err(fail(400, "Choose a project."));
        }
        let projects = service.store.projects().await?;
        let project = project_id.and_then(|id| {
            projects
                .iter()
                .find(|p| p["id"].as_i64() == id.parse::<i64>().ok() && p["hiddenAt"] == 0)
        });
        if project_id.is_some() && project.is_none() {
            return Err(fail(404, "Project not found."));
        }
        let mut payload = json!({"scope":scope});
        if let Some(project) = project {
            payload["workingDir"] = project["path"].clone();
        }
        if suffix == "config-directory" {
            if verb == Method::PATCH {
                let data = body(req, 8192).await?;
                if data.get("value").is_none()
                    || (!data["value"].is_null() && !data["value"].is_string())
                {
                    return Err(fail(400, "Invalid configuration directory."));
                }
                let mut save = payload.clone();
                save["value"] = data["value"].clone();
                rpc(&service, "SAVE_CLAUDE_CONFIG_DIR", save).await?;
            }
            return Ok(reply(
                200,
                rpc(&service, "GET_CLAUDE_CONFIG_DIR", payload).await?,
            ));
        }
        if suffix != "settings" {
            return Err(fail(404, "Not found"));
        }
        if verb == Method::PATCH {
            let data = body(req, 8192).await?;
            let key = data["key"].as_str().unwrap_or("");
            if !key.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
                || !key.chars().all(|c| c.is_ascii_alphanumeric())
                || ["constructor", "prototype"].contains(&key)
                || data.get("value").is_none()
            {
                return Err(fail(400, "Invalid setting."));
            }
            let mut save = payload.clone();
            save["key"] = json!(key);
            save["value"] = data["value"].clone();
            rpc(&service, "SAVE_CLAUDE_SETTINGS", save).await?;
        }
        let mut raw = rpc(&service, "GET_CLAUDE_SETTINGS", payload).await?;
        let effective = rpc(
            &service,
            "GET_CLAUDE_SETTINGS",
            if let Some(project) = project {
                json!({"workingDir":project["path"]})
            } else {
                json!({})
            },
        )
        .await?;
        raw["effectiveSettings"] = effective["settings"].clone();
        raw["overrides"] = effective.get("overrides").cloned().unwrap_or(json!([]));
        return Ok(reply(200, raw));
    }
    let _ = StatusCode::OK;
    Err(fail(404, "Not found"))
}
