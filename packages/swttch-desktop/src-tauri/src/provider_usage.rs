use crate::util::{atomic_write, now};
use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::{collections::HashMap, path::PathBuf, sync::Arc, time::Duration};
use tokio::sync::Mutex;
#[derive(Clone)]
pub struct ProviderUsage {
    client: reqwest::Client,
    home: PathBuf,
    readers: Arc<Mutex<HashMap<String, Arc<Mutex<Reader>>>>>,
    successful: Arc<Mutex<HashMap<String, Value>>>,
}
#[derive(Default)]
struct Reader {
    snapshot: Option<Value>,
    expires: i64,
    active: bool,
}
#[derive(Debug)]
struct ProviderError {
    code: String,
    retry: Option<i64>,
}
impl std::fmt::Display for ProviderError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.code)
    }
}
impl std::error::Error for ProviderError {}
fn error(code: &str, retry: Option<i64>) -> anyhow::Error {
    ProviderError {
        code: code.into(),
        retry,
    }
    .into()
}
fn failure(error: &anyhow::Error) -> Value {
    let detail = error.downcast_ref::<ProviderError>();
    let code = detail.map(|e| e.code.as_str()).unwrap_or("unavailable");
    let message = match code {
        "token_expired" => "Claude 로그인을 갱신한 뒤 다시 시도해 주세요.",
        "credentials_not_found" => "Claude CLI에 로그인한 뒤 다시 시도해 주세요.",
        "rate_limited" => "사용량 조회 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.",
        "forbidden" => "사용량 API 접근이 거부됐습니다. 네트워크와 계정 권한을 확인해 주세요.",
        "server_error" => "Claude 서비스에서 응답하지 못했습니다. 잠시 후 다시 시도해 주세요.",
        "api_key" => "API 키 인증에서는 구독 계정의 사용 한도를 조회할 수 없습니다.",
        _ => "계정 정보를 조회하지 못했습니다. Claude 로그인과 네트워크를 확인해 주세요.",
    };
    let mut value = json!({"code":code,"message":message});
    if let Some(retry) = detail.and_then(|e| e.retry) {
        value["retryAfterSec"] = json!(retry);
    }
    value
}
fn time(value: &Value) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(value.as_str()?)
        .ok()
        .map(|d| d.timestamp_millis())
}
impl ProviderUsage {
    pub fn new() -> Self {
        Self {
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(15))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .unwrap(),
            home: std::env::var_os("CCG_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| dirs::home_dir().unwrap().join(".claude-code-gui")),
            readers: Arc::new(Mutex::new(HashMap::new())),
            successful: Arc::new(Mutex::new(HashMap::new())),
        }
    }
    pub async fn invalidate(&self) {
        self.readers.lock().await.clear();
    }
    async fn live_credentials(&self) -> Result<Value> {
        if let Ok(token) = std::env::var("CLAUDE_CODE_OAUTH_TOKEN") {
            if !token.is_empty() {
                return Ok(
                    json!({"claudeAiOauth":{"accessToken":token,"expiresAt":9007199254740991_i64}}),
                );
            }
        }
        if std::env::var_os("ANTHROPIC_API_KEY").is_some() {
            return Err(error("api_key", None));
        }
        #[cfg(target_os = "macos")]
        {
            let mut command = tokio::process::Command::new("security");
            command.args([
                "find-generic-password",
                "-s",
                "Claude Code-credentials",
                "-w",
            ]);
            let output = command
                .output()
                .await
                .map_err(|_| error("credentials_not_found", None))?;
            if !output.status.success() {
                return Err(error("credentials_not_found", None));
            }
            Ok(serde_json::from_slice(&output.stdout)?)
        }
        #[cfg(not(target_os = "macos"))]
        {
            let directory = std::env::var_os("CLAUDE_CONFIG_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| dirs::home_dir().unwrap().join(".claude"));
            Ok(serde_json::from_slice(
                &std::fs::read(directory.join(".credentials.json"))
                    .map_err(|_| error("credentials_not_found", None))?,
            )?)
        }
    }
    fn account_path(&self, id: &str) -> Result<PathBuf> {
        if !id.starts_with("acc-") || !id[4..].bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
            bail!("Invalid account id");
        }
        Ok(self.home.join("accounts").join(format!("{id}.json")))
    }
    pub async fn prepare_account(&self, id: &str) -> Result<Value> {
        let path = self.account_path(id)?;
        let original = std::fs::read(&path).map_err(|_| error("token_expired", None))?;
        let mut snapshot: Value = serde_json::from_slice(&original)?;
        let text = snapshot["credentials"]
            .as_str()
            .context("Invalid account snapshot")?;
        let mut credentials: Value = serde_json::from_str(text)?;
        if credentials["claudeAiOauth"]["accessToken"]
            .as_str()
            .is_none_or(|s| s.trim().is_empty())
        {
            return Err(error("token_expired", None));
        }
        if credentials["claudeAiOauth"]["expiresAt"]
            .as_i64()
            .unwrap_or(0)
            > now()
        {
            return Ok(credentials);
        }
        let refresh = credentials["claudeAiOauth"]["refreshToken"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| error("token_expired", None))?;
        let mut payload = json!({"grant_type":"refresh_token","refresh_token":refresh,"client_id":"9d1c250a-e61b-44d9-88ed-5944d1962f5e"});
        if let Some(scopes) = credentials["claudeAiOauth"]["scopes"].as_array() {
            if !scopes.is_empty() {
                payload["scope"] = json!(scopes
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(" "));
            }
        }
        let response = self
            .client
            .post("https://platform.claude.com/v1/oauth/token")
            .json(&payload)
            .send()
            .await?;
        if !response.status().is_success() {
            return Err(if response.status().as_u16() == 429 {
                error(
                    "rate_limited",
                    Some(
                        response
                            .headers()
                            .get("retry-after")
                            .and_then(|v| v.to_str().ok())
                            .and_then(|s| s.parse().ok())
                            .unwrap_or(60),
                    ),
                )
            } else if response.status().as_u16() >= 500 {
                error("server_error", None)
            } else {
                error("token_expired", None)
            });
        }
        let result: Value = response.json().await?;
        if !result["access_token"].is_string()
            || result["expires_in"].as_i64().is_none_or(|n| n <= 0)
        {
            return Err(error("token_expired", None));
        }
        if std::fs::read(&path)? != original {
            bail!("계정 인증 정보가 변경됐습니다. 다시 조회해 주세요.");
        }
        credentials["claudeAiOauth"]["accessToken"] = result["access_token"].clone();
        if result["refresh_token"].is_string() {
            credentials["claudeAiOauth"]["refreshToken"] = result["refresh_token"].clone();
        }
        credentials["claudeAiOauth"]["expiresAt"] =
            json!(now() + result["expires_in"].as_i64().unwrap() * 1000);
        if let Some(scope) = result["scope"].as_str() {
            credentials["claudeAiOauth"]["scopes"] =
                json!(scope.split_whitespace().collect::<Vec<_>>());
        }
        snapshot["credentials"] = json!(credentials.to_string());
        atomic_write(&path, &serde_json::to_vec(&snapshot)?)?;
        Ok(credentials)
    }
    async fn request(&self, kind: &str, token: &str) -> Result<Value> {
        let base = std::env::var("ANTHROPIC_BASE_URL")
            .unwrap_or_else(|_| "https://api.anthropic.com".into());
        let mut request = self
            .client
            .get(format!("{}/api/oauth/{kind}", base.trim_end_matches('/')))
            .bearer_auth(token);
        if kind == "usage" {
            request = request.header("anthropic-beta", "oauth-2025-04-20");
        }
        let response = request.send().await?;
        let status = response.status().as_u16();
        if status >= 400 {
            return Err(error(
                match status {
                    401 => "token_expired",
                    403 => "forbidden",
                    429 => "rate_limited",
                    500..=599 => "server_error",
                    _ => "unavailable",
                },
                if status == 429 {
                    response
                        .headers()
                        .get("retry-after")
                        .and_then(|v| v.to_str().ok())
                        .and_then(|s| s.parse().ok())
                } else {
                    None
                },
            ));
        }
        Ok(response.json().await?)
    }
    fn usage_file(&self, id: &str, suffix: &str) -> PathBuf {
        self.home.join("usage").join(format!("{id}.{suffix}.json"))
    }
    fn snapshot(&self, id: &str) -> Option<Value> {
        let data: Value =
            serde_json::from_slice(&std::fs::read(self.usage_file(id, "snapshot")).ok()?).ok()?;
        let cached = time(&data["cached_at"])?;
        if cached > now() + 60000 || now() - cached > 7 * 86400000 {
            return None;
        }
        let mut usage = data["usage"].clone();
        let mut any = false;
        if let Some(object) = usage.as_object_mut() {
            for (key, value) in object.iter_mut() {
                if [
                    "five_hour",
                    "seven_day",
                    "seven_day_sonnet",
                    "seven_day_opus",
                ]
                .contains(&key.as_str())
                {
                    if time(&value["resets_at"]).is_some_and(|reset| reset <= now()) {
                        *value = Value::Null;
                    } else if !value.is_null() {
                        any = true;
                    }
                }
            }
            if let Some(limits) = object.get_mut("limits").and_then(Value::as_array_mut) {
                limits.retain(|v| time(&v["resets_at"]).is_none_or(|reset| reset > now()));
                if !limits.is_empty() {
                    any = true;
                }
            }
        }
        if any {
            Some(json!({"usage":usage,"cachedAt":cached}))
        } else {
            None
        }
    }
    async fn usage(&self, id: Option<&str>, token: &str) -> Result<Value> {
        if let Some(id) = id {
            if let Ok(data) = std::fs::read(self.usage_file(id, "cooldown")) {
                if let Ok(value) = serde_json::from_slice::<Value>(&data) {
                    if let Some(retry) = time(&value["retry_at"]).filter(|retry| *retry > now()) {
                        return Err(error("rate_limited", Some((retry - now() + 999) / 1000)));
                    }
                }
            }
        }
        let result = self.request("usage", token).await;
        if let Some(id) = id {
            let directory = self.home.join("usage");
            let _ = std::fs::create_dir_all(directory);
            match &result {
                Ok(value) => {
                    let _ = atomic_write(
                        &self.usage_file(id, "snapshot"),
                        &serde_json::to_vec(
                            &json!({"cached_at":chrono::Utc::now().to_rfc3339(),"usage":value}),
                        )?,
                    );
                    let _ = std::fs::remove_file(self.usage_file(id, "cooldown"));
                }
                Err(error) => {
                    if let Some(error) = error.downcast_ref::<ProviderError>() {
                        if error.code == "rate_limited" {
                            let seconds = error.retry.filter(|n| *n > 0).unwrap_or(300).min(3600);
                            let _ = atomic_write(
                                &self.usage_file(id, "cooldown"),
                                &serde_json::to_vec(
                                    &json!({"retry_at":chrono::DateTime::from_timestamp_millis(now()+seconds*1000).unwrap().to_rfc3339()}),
                                )?,
                            );
                        }
                    }
                }
            }
        }
        result
    }
    async fn read(&self, id: Option<&str>, active: bool, refresh: bool) -> Value {
        let key = if active { "live" } else { id.unwrap_or("live") };
        let row = {
            let mut readers = self.readers.lock().await;
            readers
                .entry(key.into())
                .or_insert_with(|| Arc::new(Mutex::new(Reader::default())))
                .clone()
        };
        let mut row = row.lock().await;
        if row.active == active {
            if let Some(snapshot) = &row.snapshot {
                if now() < row.expires
                    && (!refresh
                        || now() - snapshot["checkedAt"].as_i64().unwrap_or(0) < 10000
                        || snapshot["errors"]["profile"]["code"] == "rate_limited"
                        || snapshot["errors"]["usage"]["code"] == "rate_limited")
                {
                    return snapshot.clone();
                }
            }
        }
        let credentials = if active {
            self.live_credentials().await
        } else {
            self.prepare_account(id.unwrap_or("")).await
        };
        let mut result = match credentials {
            Ok(credentials)
                if credentials["claudeAiOauth"]["expiresAt"]
                    .as_i64()
                    .unwrap_or(0)
                    > now() =>
            {
                if let Some(token) = credentials["claudeAiOauth"]["accessToken"].as_str() {
                    let profile = self.request("profile", token).await;
                    let registry = std::fs::read(self.home.join("accounts.json"))
                        .ok()
                        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
                        .unwrap_or(json!({}));
                    let account = id.map(str::to_owned).or_else(|| {
                        profile.as_ref().ok().and_then(|p| {
                            registry["accounts"].as_object().and_then(|rows| {
                                rows.iter()
                                    .find(|(_, r)| r["emailAddress"] == p["account"]["email"])
                                    .map(|(id, _)| id.clone())
                            })
                        })
                    });
                    let usage = if profile.is_err() && active {
                        Err(anyhow::anyhow!(profile.as_ref().err().unwrap().to_string()))
                    } else {
                        self.usage(account.as_deref(), token).await
                    };
                    json!({"profile":profile.as_ref().ok(),"usage":usage.as_ref().ok(),"errors":{"profile":profile.as_ref().err().map(failure),"usage":usage.as_ref().err().map(failure)}})
                } else {
                    let e = failure(&error("token_expired", None));
                    json!({"profile":null,"usage":null,"errors":{"profile":e,"usage":e}})
                }
            }
            Ok(_) => {
                let e = failure(&error("token_expired", None));
                json!({"profile":null,"usage":null,"errors":{"profile":e,"usage":e}})
            }
            Err(error) => {
                let e = failure(&error);
                json!({"profile":null,"usage":null,"errors":{"profile":e,"usage":e}})
            }
        };
        result["checkedAt"] = json!(now());
        let retry = result["errors"]["profile"]["retryAfterSec"]
            .as_i64()
            .unwrap_or(0)
            .max(
                result["errors"]["usage"]["retryAfterSec"]
                    .as_i64()
                    .unwrap_or(0),
            );
        row.expires = now() + 60000.max(retry * 1000);
        row.active = active;
        row.snapshot = Some(result.clone());
        result
    }
    pub async fn live(&self, refresh: bool) -> Value {
        self.read(None, true, refresh).await
    }
    pub async fn accounts(
        &self,
        accounts: &[Value],
        refresh: bool,
        account_id: Option<&str>,
    ) -> Value {
        let mut results = vec![];
        for account in accounts {
            let id = account["id"].as_str().unwrap_or("");
            let mut data = self
                .read(
                    Some(id),
                    account["active"] == true,
                    refresh && account_id.is_none_or(|current| current == id),
                )
                .await;
            if data["profile"]["account"]["email"]
                .as_str()
                .is_some_and(|email| account["emailAddress"] != email)
            {
                self.invalidate().await;
                data = json!({"profile":null,"usage":null,"checkedAt":data["checkedAt"],"errors":{"profile":{"code":"account_changed","message":"계정이 변경됐습니다. 다시 조회해 주세요."},"usage":{"code":"account_changed","message":"계정이 변경됐습니다. 다시 조회해 주세요."}}});
            } else if !data["usage"].is_null() {
                self.successful.lock().await.insert(
                    id.into(),
                    json!({"email":account["emailAddress"],"data":data}),
                );
                data["usageStale"] = json!(false);
            } else {
                let previous = self
                    .successful
                    .lock()
                    .await
                    .get(id)
                    .cloned()
                    .filter(|p| p["email"] == account["emailAddress"]);
                let fallback = previous
                    .map(|p| json!({"usage":p["data"]["usage"],"cachedAt":p["data"]["checkedAt"]}))
                    .or_else(|| self.snapshot(id));
                if let Some(fallback) = fallback {
                    data["usage"] = fallback["usage"].clone();
                    data["attemptedAt"] = data["checkedAt"].clone();
                    data["checkedAt"] = fallback["cachedAt"].clone();
                    data["usageStale"] = json!(true);
                } else {
                    data["usageStale"] = json!(false);
                }
            }
            let mut row = account.clone();
            crate::store::merge_object(&mut row, &data);
            results.push(row);
        }
        json!({"accounts":results})
    }
}
impl Default for ProviderUsage {
    fn default() -> Self {
        Self::new()
    }
}
