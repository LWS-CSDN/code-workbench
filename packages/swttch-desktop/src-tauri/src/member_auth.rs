use crate::{
    store::Store,
    util::{atomic_write, control_token, now, random_hex},
};
use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::{collections::HashMap, path::PathBuf, sync::Arc};
use tokio::sync::Mutex;

#[derive(Debug)]
pub struct RemoteError {
    pub status: u16,
    pub reason: String,
    pub message: String,
    pub verification: Option<Value>,
}
impl std::fmt::Display for RemoteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}
impl std::error::Error for RemoteError {}
#[derive(Clone)]
pub struct MemberAuth {
    store: Store,
    origin: url::Url,
    client: reqwest::Client,
    key: [u8; 32],
    vault: Arc<Mutex<Value>>,
    pending: Arc<Mutex<HashMap<String, Value>>>,
    plugin_home: PathBuf,
}
impl MemberAuth {
    pub fn open(store: Store, plugin_home: PathBuf) -> Result<Self> {
        let origin = url::Url::parse(
            &std::env::var("SWTTCH_MEMBER_API_URL")
                .unwrap_or_else(|_| "https://just-swttch.com".into()),
        )?;
        if origin.scheme() != "https"
            && !matches!(origin.host_str(), Some("localhost" | "127.0.0.1"))
        {
            bail!("Member authentication requires HTTPS.");
        }
        let bytes = hex::decode(control_token(&store.home.join("member-auth"))?)?;
        let key: [u8; 32] = bytes
            .try_into()
            .map_err(|_| anyhow::anyhow!("Invalid member key"))?;
        let path = store.home.join("member-sessions.enc");
        let vault = if path.exists() {
            (||->Result<Value>{let saved:Value=serde_json::from_slice(&std::fs::read(&path)?)?;let iv=hex::decode(saved["iv"].as_str().context("Invalid vault IV")?)?;
                let mut data=hex::decode(saved["data"].as_str().context("Invalid vault data")?)?;data.extend(hex::decode(saved["tag"].as_str().context("Invalid vault tag")?)?);
                if iv.len()!=12 {bail!("Invalid vault IV");}
                let cipher=Aes256Gcm::new_from_slice(&key)?;let plain=cipher.decrypt(Nonce::from_slice(&iv),data.as_ref()).map_err(|_|anyhow::anyhow!("Vault decryption failed"))?;
                Ok(serde_json::from_slice(&plain)?)})().map_err(|_|anyhow::anyhow!("Could not read saved Swttch sessions. Your projects and conversations are unchanged."))?
        } else {
            json!({})
        };
        Ok(Self {
            store,
            origin,
            client: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(15))
                .build()?,
            key,
            vault: Arc::new(Mutex::new(vault)),
            pending: Arc::new(Mutex::new(HashMap::new())),
            plugin_home,
        })
    }
    fn persist(&self, vault: &Value) -> Result<()> {
        let iv = hex::decode(random_hex(12))?;
        let cipher = Aes256Gcm::new_from_slice(&self.key)?;
        let data = cipher
            .encrypt(Nonce::from_slice(&iv), serde_json::to_vec(vault)?.as_ref())
            .map_err(|_| anyhow::anyhow!("Vault encryption failed"))?;
        let (data, tag) = data.split_at(data.len() - 16);
        atomic_write(
            &self.store.home.join("member-sessions.enc"),
            &serde_json::to_vec(
                &json!({"iv":hex::encode(iv),"tag":hex::encode(tag),"data":hex::encode(data)}),
            )?,
        )
    }
    async fn send(
        &self,
        path: &str,
        method: &str,
        body: Option<Value>,
        token: Option<&str>,
    ) -> Result<Value> {
        let mut request = self
            .client
            .request(
                reqwest::Method::from_bytes(method.as_bytes())?,
                self.origin.join(path)?,
            )
            .header("content-type", "application/json")
            .header("origin", self.origin.origin().ascii_serialization());
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await?;
        let status = response.status().as_u16();
        let verification = response
            .headers()
            .get("x-swttch-verification-ticket")
            .and_then(|h| h.to_str().ok())
            .zip(
                response
                    .headers()
                    .get("x-swttch-verification-expires-at")
                    .and_then(|h| h.to_str().ok()),
            )
            .map(|(ticket, expires)| json!({"ticket":ticket,"expiresAt":expires}));
        let mut value: Value = response.json().await?;
        if status >= 400 {
            let reason = value["code"]
                .as_str()
                .or(value["error"].as_str())
                .unwrap_or("")
                .to_owned();
            let message = match reason.as_str() {
                "INVALID_EMAIL_OR_PASSWORD" => {
                    "The email or password is incorrect. Try again or reset your password."
                }
                "USER_ALREADY_EXISTS" => {
                    "This email is already registered. Sign in or reset your password."
                }
                "MISSING_OR_NULL_ORIGIN" | "INVALID_ORIGIN" => {
                    "Could not verify this sign-in request. Restart Swttch and try again."
                }
                _ => value["error_description"]
                    .as_str()
                    .or(value["message"].as_str())
                    .or(value["error"].as_str())
                    .unwrap_or("Swttch server is unavailable."),
            }
            .to_owned();
            return Err(RemoteError {
                status,
                reason,
                message,
                verification,
            }
            .into());
        }
        if let Some(v) = verification {
            value["verification"] = v;
        }
        Ok(value)
    }
    pub async fn read(&self) -> Result<Value> {
        let expired = {
            let vault = self.vault.lock().await;
            vault
                .as_object()
                .context("Invalid member vault")?
                .iter()
                .filter(|(_, saved)| parse_time(&saved["expiresAt"]).unwrap_or(0) <= now())
                .map(|(id, _)| id.clone())
                .collect::<Vec<_>>()
        };
        if !expired.is_empty() {
            let mut vault = self.vault.lock().await;
            for id in &expired {
                vault.as_object_mut().unwrap().remove(id);
                self.store.remove_member(id).await?;
            }
            self.persist(&vault)?;
        }
        let record = self.store.members().await?;
        if let Some(id) = record["activeAccountId"].as_str() {
            if self.vault.lock().await.get(id).is_some() {
                let result = self.entitlement(id, false).await;
                if result.is_err() && self.vault.lock().await.get(id).is_some() {
                    return result;
                }
            }
        }
        let record = self.store.members().await?;
        let vault = self.vault.lock().await;
        let accounts = record["accounts"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|row| {
                row["id"].as_str().is_some_and(|id| {
                    vault[id]["token"].is_string()
                        && parse_time(&vault[id]["expiresAt"]).unwrap_or(0) > now()
                })
            })
            .map(|row| {
                let mut row = row.clone();
                row["entitlement"] = vault[row["id"].as_str().unwrap()]
                    .get("entitlement")
                    .cloned()
                    .unwrap_or(json!({"plan":"free","benefits":[]}));
                row
            })
            .collect::<Vec<_>>();
        let active = accounts
            .iter()
            .find(|r| r["id"] == record["activeAccountId"])
            .or(accounts.first())
            .map(|r| r["id"].clone())
            .unwrap_or(Value::Null);
        drop(vault);
        if active != record["activeAccountId"] && !active.is_null() {
            self.store
                .select_member(active.as_str().map(str::to_owned))
                .await?;
        }
        let legacy = std::fs::read(self.plugin_home.join("profile.json"))
            .ok()
            .and_then(|s| serde_json::from_slice::<Value>(&s).ok())
            .is_some_and(|v| v["uuid"].as_str().is_some_and(|s| !s.is_empty()));
        Ok(json!({"activeAccountId":active,"accounts":accounts,"legacyInstallation":legacy}))
    }
    pub async fn entitlement(&self, id: &str, force: bool) -> Result<Value> {
        let saved = self
            .vault
            .lock()
            .await
            .get(id)
            .cloned()
            .context("Sign in to your Swttch account.")?;
        if force || saved["verifiedAt"].as_i64().unwrap_or(0) + 86400000 <= now() {
            let token = saved["token"].as_str().context("Invalid member session")?;
            let result = async {
                let profile = self
                    .send("/api/members/me", "GET", None, Some(token))
                    .await?;
                let rights = self
                    .send("/api/members/me/entitlement", "GET", None, Some(token))
                    .await?;
                Ok::<_, anyhow::Error>((profile, rights))
            }
            .await;
            match result {
                Ok((profile, rights)) => {
                    let mut vault = self.vault.lock().await;
                    if parse_time(&profile["expiresAt"]).is_some() {
                        vault[id]["expiresAt"] = profile["expiresAt"].clone();
                    }
                    vault[id]["entitlement"] = rights;
                    vault[id]["verifiedAt"] = json!(now());
                    self.persist(&vault)?;
                }
                Err(error) => {
                    if error
                        .downcast_ref::<RemoteError>()
                        .is_some_and(|e| e.status == 401)
                    {
                        let mut vault = self.vault.lock().await;
                        vault.as_object_mut().unwrap().remove(id);
                        self.persist(&vault)?;
                        drop(vault);
                        self.store.remove_member(id).await?;
                        bail!("Your Swttch session expired. Please sign in again.");
                    }
                    if saved.get("entitlement").is_none() {
                        return Err(error);
                    }
                }
            }
        }
        Ok(self.vault.lock().await[id]["entitlement"].clone())
    }
    async fn save_session(&self, token: &str) -> Result<Value> {
        let profile = self
            .send("/api/members/me", "GET", None, Some(token))
            .await?;
        if profile["id"].as_str().is_none_or(str::is_empty)
            || profile["email"].as_str().is_none_or(str::is_empty)
            || parse_time(&profile["expiresAt"]).is_none()
        {
            bail!("Invalid Swttch account response.");
        }
        if let Ok(bytes) = std::fs::read(self.plugin_home.join("license.json")) {
            if let Ok(license) = serde_json::from_slice::<Value>(&bytes) {
                if let Some(key) = license["licenseKey"].as_str().filter(|s| !s.is_empty()) {
                    let _ = self
                        .send(
                            "/api/members/me/license-links",
                            "POST",
                            Some(json!({"sponsorKey":key})),
                            Some(token),
                        )
                        .await;
                }
            }
        }
        let rights = self
            .send("/api/members/me/entitlement", "GET", None, Some(token))
            .await?;
        {
            let mut vault = self.vault.lock().await;
            vault[profile["id"].as_str().unwrap()] = json!({"token":token,"expiresAt":profile["expiresAt"],"entitlement":rights,"verifiedAt":now()});
            self.persist(&vault)?;
        }
        self.store.add_member(&profile).await?;
        self.read().await
    }
    pub async fn config(&self) -> Result<Value> {
        self.send("/api/auth/config", "GET", None, None).await
    }
    pub async fn email(&self, body: Value) -> Result<Value> {
        let action = body["action"].as_str().unwrap_or("");
        let email = body["email"].as_str().unwrap_or("");
        let password = body["password"].as_str().unwrap_or("");
        if email.encode_utf16().count() > 254
            || !regex::Regex::new(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
                .expect("Valid email pattern")
                .is_match(email)
        {
            bail!("Enter a valid email address.");
        }
        if ["sign-in", "sign-up"].contains(&action)
            && !(8..=128).contains(&password.encode_utf16().count())
        {
            bail!("Use a password with 8–128 characters.");
        }
        match action {
            "sign-in" => {
                let response = self
                    .send(
                        "/api/auth/sign-in/email",
                        "POST",
                        Some(json!({"email":email,"password":password})),
                        None,
                    )
                    .await;
                let response = match response {
                    Ok(value) => value,
                    Err(error) => {
                        if let Some(remote) = error.downcast_ref::<RemoteError>() {
                            if remote.reason == "EMAIL_NOT_VERIFIED" {
                                return Ok(
                                    json!({"verifyEmail":true,"verification":remote.verification}),
                                );
                            }
                        }
                        return Err(error);
                    }
                };
                let token = response["token"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .context("Swttch did not return a login session.")?;
                self.save_session(token).await
            }
            "sign-up" => {
                let name = body["name"]
                    .as_str()
                    .filter(|name| !name.trim().is_empty() && name.encode_utf16().count() <= 100)
                    .context("Enter your name.")?;
                let response = self
                    .send(
                        "/api/auth/sign-up/email",
                        "POST",
                        Some(json!({"email":email,"password":password,"name":name.trim()})),
                        None,
                    )
                    .await?;
                Ok(json!({"verifyEmail":true,"verification":response["verification"]}))
            }
            "verification-status" => {
                let ticket = body["ticket"]
                    .as_str()
                    .filter(|s| {
                        s.len() == 64
                            && s.bytes()
                                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                    })
                    .context("Verification request not found.")?;
                let mut result = self
                    .send(
                        "/api/auth/email-verification/status",
                        "POST",
                        Some(json!({"ticket":ticket})),
                        None,
                    )
                    .await?;
                if result["email"].as_str().unwrap_or("").to_lowercase() != email.to_lowercase() {
                    bail!("Verification request not found.");
                }
                result["ticket"] = json!(ticket);
                Ok(json!({"verification":result}))
            }
            "resend" | "ensure-verification" => {
                let response = self
                    .send(
                        "/api/auth/send-verification-email",
                        "POST",
                        Some(json!({"email":email,"force":action=="resend"})),
                        None,
                    )
                    .await?;
                Ok(json!({"sent":action=="resend","verification":response["verification"]}))
            }
            "reset" => {
                self.send(
                    "/api/auth/request-password-reset",
                    "POST",
                    Some(json!({"email":email,"redirectTo":self.origin.join("/login")?.as_str()})),
                    None,
                )
                .await?;
                Ok(json!({"sent":true}))
            }
            _ => bail!("Unsupported sign-in action."),
        }
    }
    pub async fn begin(&self, owner: &str, provider: Option<&str>) -> Result<Value> {
        if provider.is_some_and(|p| !["google", "github"].contains(&p)) {
            bail!("Unsupported sign-in provider.");
        }
        let response = self
            .send(
                "/api/auth/device/code",
                "POST",
                Some(json!({"client_id":"swttch-desktop"})),
                None,
            )
            .await?;
        if !response["device_code"].is_string()
            || !response["user_code"].is_string()
            || !response["expires_in"].is_number()
        {
            bail!("Invalid sign-in response.");
        }
        let id = uuid::Uuid::new_v4().to_string();
        let mut pending = self.pending.lock().await;
        pending.retain(|_, v| v["owner"] != owner && v["expiresAt"].as_i64().unwrap_or(0) >= now());
        let expires = now() + response["expires_in"].as_i64().unwrap_or(0) * 1000;
        let interval = response["interval"].as_i64().unwrap_or(5).max(1);
        pending.insert(id.clone(),json!({"owner":owner,"code":response["device_code"],"expiresAt":expires,"interval":interval,"nextPollAt":0}));
        let mut url = self.origin.join("/login")?;
        url.query_pairs_mut()
            .append_pair("user_code", response["user_code"].as_str().unwrap());
        if let Some(provider) = provider {
            url.query_pairs_mut().append_pair("provider", provider);
        }
        Ok(
            json!({"id":id,"userCode":response["user_code"],"url":url.as_str(),"expiresAt":expires,"interval":interval}),
        )
    }
    pub async fn poll(&self, owner: &str, id: &str) -> Result<Value> {
        let mut pending = self.pending.lock().await;
        let request = pending
            .get_mut(id)
            .filter(|r| r["owner"] == owner)
            .context("Sign-in request not found.")?;
        if now() > request["expiresAt"].as_i64().unwrap_or(0) {
            pending.remove(id);
            bail!("Sign-in timed out. Please try again.");
        }
        if now() < request["nextPollAt"].as_i64().unwrap_or(0) {
            return Ok(json!({"pending":true}));
        }
        request["nextPollAt"] = json!(now() + request["interval"].as_i64().unwrap_or(5) * 1000);
        if !request["token"].is_string() {
            let result=self.send("/api/auth/device/token","POST",Some(json!({"client_id":"swttch-desktop","device_code":request["code"],"grant_type":"urn:ietf:params:oauth:grant-type:device_code"})),None).await;
            match result {
                Ok(result) => request["token"] = result["access_token"].clone(),
                Err(error) => {
                    if let Some(error) = error.downcast_ref::<RemoteError>() {
                        match error.reason.as_str() {
                            "access_denied" => {
                                pending.remove(id);
                                return Ok(json!({"denied":true}));
                            }
                            "slow_down" => {
                                request["interval"] =
                                    json!(request["interval"].as_i64().unwrap_or(5) + 5);
                                return Ok(json!({"pending":true}));
                            }
                            "authorization_pending" => return Ok(json!({"pending":true})),
                            _ => {}
                        }
                    }
                    return Err(error);
                }
            }
        }
        let token = request["token"]
            .as_str()
            .context("Swttch did not return a login session.")?
            .to_owned();
        let result = self.save_session(&token).await?;
        pending.remove(id);
        Ok(result)
    }
    pub async fn cancel(&self, owner: &str, id: &str) {
        let mut pending = self.pending.lock().await;
        if pending.get(id).is_some_and(|v| v["owner"] == owner) {
            pending.remove(id);
        }
    }
    pub async fn select(&self, id: &str) -> Result<Value> {
        if self
            .vault
            .lock()
            .await
            .get(id)
            .is_none_or(|saved| parse_time(&saved["expiresAt"]).unwrap_or(0) <= now())
        {
            bail!("Please sign in to this Swttch account again.");
        }
        self.entitlement(id, false).await?;
        self.store.select_member(Some(id.into())).await?;
        self.read().await
    }
    pub async fn logout(&self, id: &str) -> Result<Value> {
        let saved = self.vault.lock().await.get(id).cloned();
        if let Some(token) = saved.as_ref().and_then(|s| s["token"].as_str()) {
            let _ = self
                .send("/api/auth/sign-out", "POST", None, Some(token))
                .await;
        }
        let mut vault = self.vault.lock().await;
        vault.as_object_mut().unwrap().remove(id);
        self.persist(&vault)?;
        drop(vault);
        self.store.remove_member(id).await?;
        self.read().await
    }
}
fn parse_time(value: &Value) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(value.as_str()?)
        .ok()
        .map(|d| d.timestamp_millis())
}
