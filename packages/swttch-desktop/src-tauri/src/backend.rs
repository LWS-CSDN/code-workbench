use crate::util::{control_token, random_hex};
use anyhow::{bail, Context, Result};
use futures_util::{
    future::{BoxFuture, Shared},
    FutureExt, SinkExt, StreamExt,
};
use serde_json::{json, Value};
use std::{collections::HashMap, path::PathBuf, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::Child,
    sync::{watch, Mutex},
};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{client::IntoClientRequest, Message},
};

#[cfg(unix)]
use tokio::process::Command;

type PendingRead = (String, Shared<BoxFuture<'static, Result<Value, String>>>);

pub struct Backend {
    pub token: String,
    pub target_port: u16,
    pub home: PathBuf,
    state: Mutex<BackendState>,
    start_lock: Mutex<()>,
    stopped: watch::Sender<u64>,
    reads: Mutex<HashMap<String, PendingRead>>,
}
struct BackendState {
    child: Option<Child>,
    ready: bool,
    error: String,
}
impl Backend {
    pub fn new(home: PathBuf, plugin_home: &std::path::Path) -> Result<Arc<Self>> {
        let port = std::env::var("SWTTCH_BACKEND_PORT")
            .unwrap_or_else(|_| "19836".into())
            .parse()?;
        Ok(Arc::new(Self {
            token: control_token(plugin_home)?,
            target_port: port,
            home,
            state: Mutex::new(BackendState {
                child: None,
                ready: false,
                error: "채팅 환경을 준비하고 있습니다.".into(),
            }),
            start_lock: Mutex::new(()),
            stopped: watch::channel(0).0,
            reads: Mutex::new(HashMap::new()),
        }))
    }
    fn client() -> reqwest::Client {
        reqwest::Client::builder()
            .timeout(Duration::from_millis(1500))
            .build()
            .expect("Build local HTTP client")
    }
    async fn verify(&self) -> Result<()> {
        let client = Self::client();
        let base = format!("http://127.0.0.1:{}", self.target_port);
        let version: Value = client
            .get(format!("{base}/version"))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        if !version["version"].is_string() {
            bail!("채팅 서버: 다른 서비스가 사용 중이거나 버전 응답이 올바르지 않습니다.");
        }
        let status: Value = client
            .get(format!("{base}/internal/status"))
            .header("x-ccg-token", &self.token)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        if !status["connections"].is_object() || status["sessions"]["total"].as_u64().is_none() {
            bail!("채팅 서버: 상태 조회 응답이 호환되지 않습니다.");
        }
        self.pair().await?;
        Ok(())
    }
    pub async fn pair(&self) -> Result<String> {
        let data: Value = Self::client()
            .get(format!(
                "http://127.0.0.1:{}/internal/local-pair",
                self.target_port
            ))
            .header("x-ccg-token", &self.token)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(data["code"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .context("채팅 인증 코드를 받지 못했습니다.")?
            .into())
    }
    pub async fn start(self: &Arc<Self>) -> Result<()> {
        let mut stopped = self.stopped.subscribe();
        let generation = *stopped.borrow();
        let _lock = tokio::select! {
            biased;
            _ = stopped.changed() => bail!("Chat backend start was cancelled"),
            guard = self.start_lock.lock() => guard,
        };
        let result = tokio::select! {
            biased;
            _ = stopped.changed() => Err(anyhow::anyhow!("Chat backend start was cancelled")),
            result = self.start_inner(generation) => result,
        };
        let mut state = self.state.lock().await;
        state.ready = result.is_ok();
        state.error = result
            .as_ref()
            .err()
            .map(ToString::to_string)
            .unwrap_or_else(|| "프로젝트를 선택해 시작하세요.".into());
        result
    }
    async fn start_inner(self: &Arc<Self>, generation: u64) -> Result<()> {
        // Windows may defer ECONNREFUSED beyond the short HTTP response deadline.
        // Probe the socket separately: an occupied but unresponsive port is never replaced.
        match tokio::time::timeout(
            Duration::from_secs(4),
            tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, self.target_port)),
        )
        .await
        {
            Ok(Ok(stream)) => {
                drop(stream);
                return self.verify().await;
            }
            Ok(Err(error)) if error.kind() == std::io::ErrorKind::ConnectionRefused => {}
            _ => bail!("고정 웹뷰 포트의 백엔드 상태를 확인하지 못했습니다."),
        }
        if self.state.lock().await.child.is_some() {
            bail!("실행 중인 채팅 서버에 연결하지 못했습니다. 잠시 후 다시 연결해 주세요.");
        }
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");
        let runtime = std::env::var_os("SWTTCH_RUNTIME_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| root.join("backend/dist"));
        let webview = std::env::var_os("SWTTCH_WEBVIEW_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                if std::env::var_os("SWTTCH_RUNTIME_DIR").is_some() {
                    runtime.join("webview")
                } else {
                    root.join("webview/dist")
                }
            });
        let fallback = (runtime.clone(), webview.clone());
        let (runtime, webview) = crate::runtime_update::resolve(&self.home, runtime, webview).await;
        let result = self.start_runtime(&runtime, &webview, generation).await;
        if let Err(error) = &result {
            if runtime != fallback.0 {
                self.stop_child().await;
                crate::runtime_update::reject(&runtime, &error.to_string());
                return self
                    .start_runtime(&fallback.0, &fallback.1, generation)
                    .await;
            }
        }
        result
    }
    async fn start_runtime(
        self: &Arc<Self>,
        runtime: &std::path::Path,
        webview: &std::path::Path,
        generation: u64,
    ) -> Result<()> {
        let entry = runtime.join("backend.mjs");
        if !entry.exists() || !webview.join("index.html").exists() {
            bail!("채팅 실행 파일이 없습니다. runtime-build를 실행해 주세요.");
        }
        let pair = random_hex(24);
        let executable =
            std::env::var_os("SWTTCH_NODE_EXECUTABLE").unwrap_or_else(|| "node".into());
        let mut command =
            crate::util::background_command(dunce::simplified(std::path::Path::new(&executable)));
        let mut child = command
            .arg(dunce::simplified(&entry))
            .env("PATH", crate::util::command_path())
            .current_dir(dunce::simplified(runtime))
            .env("ELECTRON_RUN_AS_NODE", "1")
            .env("NODE_ENV", "production")
            .env("JETBRAINS_MODE", "false")
            .env("PORT", self.target_port.to_string())
            .env("CCG_BIND", "127.0.0.1")
            .env("WEBVIEW_DIR", dunce::simplified(webview))
            .env("CCG_AUTH_TOKEN", &self.token)
            .env("CCG_INITIAL_PAIR_CODE", &pair)
            .env("CCG_HOME", dunce::simplified(&self.home))
            .env("CCG_HOST_PID", std::process::id().to_string())
            .env("CCG_DISABLE_IDLE_SHUTDOWN", "true")
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        let mut lines = BufReader::new(child.stdout.take().context("Missing chat stdout")?).lines();
        if let Some(stderr) = child.stderr.take() {
            let mut lines = BufReader::new(stderr).lines();
            let token = self.token.clone();
            let path = self.home.join("desktop-backend.log");
            tokio::spawn(async move {
                while let Ok(Some(line)) = lines.next_line().await {
                    use std::io::Write;
                    if let Ok(mut file) = std::fs::OpenOptions::new()
                        .append(true)
                        .create(true)
                        .open(&path)
                    {
                        let _ = writeln!(
                            file,
                            "{}",
                            line.replace(&token, "[redacted]")
                                .replace(&pair, "[redacted]")
                        );
                    }
                }
            });
        }
        let mut state = self.state.lock().await;
        if *self.stopped.borrow() != generation {
            drop(state);
            let _ = child.kill().await;
            bail!("Chat backend start was cancelled");
        }
        state.child = Some(child);
        drop(state);
        let expected = self.target_port;
        let ready = tokio::time::timeout(Duration::from_secs(30), async {
            while let Some(line) = lines.next_line().await? {
                if let Some(port) = line.strip_prefix("PORT:") {
                    if port.parse::<u16>().ok() != Some(expected) {
                        bail!("백엔드가 고정 웹뷰 포트에서 시작되지 않았습니다.");
                    }
                    return Ok(());
                }
            }
            bail!("백엔드가 준비 전에 종료됐습니다.")
        })
        .await;
        match ready {
            Ok(Ok(())) => {}
            Ok(Err(error)) => {
                self.stop_child().await;
                return Err(error);
            }
            Err(_) => {
                self.stop_child().await;
                bail!("백엔드 준비 시간이 초과됐습니다. 다시 시도해 주세요.");
            }
        }
        // Continue draining stdout so the child cannot block on a full pipe.
        tokio::spawn(async move { while let Ok(Some(_)) = lines.next_line().await {} });
        if let Err(error) = self.verify().await {
            self.stop_child().await;
            return Err(error);
        }
        Ok(())
    }
    pub async fn status(&self) -> (bool, String) {
        let mut state = self.state.lock().await;
        if state
            .child
            .as_mut()
            .is_some_and(|child| child.try_wait().ok().flatten().is_some())
        {
            state.child = None;
            state.ready = false;
            state.error = "채팅 연결이 종료됐습니다. 다시 연결해 주세요.".into();
        }
        (state.ready, state.error.clone())
    }
    pub async fn connected(&self, ready: bool) {
        let mut state = self.state.lock().await;
        state.ready = ready;
        state.error = if ready {
            "프로젝트를 선택해 시작하세요."
        } else {
            "채팅 연결이 끊겼습니다. 재연결 중입니다. 서버가 종료됐다면 재시도를 선택해 주세요."
        }
        .into();
    }
    pub async fn stop(&self) {
        self.stopped
            .send_modify(|generation| *generation = generation.wrapping_add(1));
        self.stop_child().await;
    }
    async fn stop_child(&self) {
        let child = self.state.lock().await.child.take();
        if let Some(mut child) = child {
            #[cfg(unix)]
            {
                if let Some(pid) = child.id() {
                    let _ = Command::new("kill")
                        .arg("-TERM")
                        .arg(pid.to_string())
                        .status()
                        .await;
                }
            }
            #[cfg(not(unix))]
            {
                let _ = child.start_kill();
            }
            if tokio::time::timeout(Duration::from_secs(5), child.wait())
                .await
                .is_err()
            {
                let _ = child.kill().await;
            }
        }
        self.state.lock().await.ready = false;
    }
    async fn rpc_inner(&self, kind: &str, payload: Value, timeout: u64) -> Result<Value> {
        let request_id = uuid::Uuid::new_v4().to_string();
        let future = async {
            let mut request = format!("ws://127.0.0.1:{}/ws?env=BROWSER", self.target_port)
                .into_client_request()?;
            request.headers_mut().insert(
                "sec-websocket-protocol",
                format!("ccg-auth, {}", self.token).parse()?,
            );
            let (mut socket, _) = connect_async(request).await?;
            socket
                .send(Message::Text(
                    json!({"type":kind,"payload":payload,"requestId":request_id})
                        .to_string()
                        .into(),
                ))
                .await?;
            while let Some(message) = socket.next().await {
                if let Ok(Message::Text(text)) = message {
                    if let Ok(value) = serde_json::from_str::<Value>(&text) {
                        if value["payload"]["requestId"] == request_id {
                            let _ = socket.close(None).await;
                            if value["type"] == "ERROR" {
                                bail!(
                                    "{}",
                                    value["payload"]["error"]
                                        .as_str()
                                        .unwrap_or("채팅 백엔드 요청을 처리하지 못했습니다.")
                                );
                            }
                            if value["type"] == "ACK" {
                                return Ok(value["payload"].clone());
                            }
                        }
                    }
                }
            }
            bail!("채팅 백엔드 연결이 종료됐습니다.")
        };
        tokio::time::timeout(Duration::from_millis(timeout), future)
            .await
            .context("채팅 백엔드 요청 시간이 초과됐습니다.")?
    }
    pub async fn rpc(self: &Arc<Self>, kind: &str, payload: Value, timeout: u64) -> Result<Value> {
        if !kind.starts_with("GET_") {
            return self.rpc_inner(kind, payload, timeout).await;
        }
        let key = json!([kind, payload]).to_string();
        let mut reads = self.reads.lock().await;
        let (generation, future) = if let Some(entry) = reads.get(&key) {
            entry.clone()
        } else {
            let backend = self.clone();
            let kind = kind.to_owned();
            let generation = uuid::Uuid::new_v4().to_string();
            let future = async move {
                backend
                    .rpc_inner(&kind, payload, timeout)
                    .await
                    .map_err(|e| e.to_string())
            }
            .boxed()
            .shared();
            reads.insert(key.clone(), (generation.clone(), future.clone()));
            (generation, future)
        };
        drop(reads);
        let result = future.await;
        let mut reads = self.reads.lock().await;
        if reads.get(&key).is_some_and(|(id, _)| id == &generation) {
            reads.remove(&key);
        }
        result.map_err(anyhow::Error::msg)
    }
}

#[cfg(test)]
mod cancellation_tests {
    use super::*;
    struct Scratch(PathBuf);
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    struct AbortTask<T>(tokio::task::JoinHandle<T>);
    impl<T> Drop for AbortTask<T> {
        fn drop(&mut self) {
            self.0.abort();
        }
    }
    #[tokio::test]
    async fn stopping_cancels_inflight_readiness_without_stopping_an_existing_server() {
        let home =
            Scratch(std::env::temp_dir().join(format!("swttch-start-cancel-{}", random_hex(8))));
        let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap();
        let address = listener.local_addr().unwrap();
        let (accepted, ready) = tokio::sync::oneshot::channel();
        let _server = AbortTask(tokio::spawn(async move {
            let (_stream, _) = listener.accept().await.unwrap();
            let _ = accepted.send(());
            std::future::pending::<()>().await;
        }));
        let mut backend = Backend::new(home.0.clone(), &home.0.join("plugin")).unwrap();
        Arc::get_mut(&mut backend).unwrap().target_port = address.port();
        let owned = backend.clone();
        let mut starting = AbortTask(tokio::spawn(async move { owned.start().await }));
        ready.await.unwrap();
        backend.stop().await;
        let result = tokio::time::timeout(Duration::from_millis(250), &mut starting.0).await;
        assert!(
            result.is_ok(),
            "an outstanding readiness/update check must be cancelled promptly"
        );
        assert!(result.unwrap().unwrap().is_err());
        assert!(
            tokio::net::TcpStream::connect(address).await.is_ok(),
            "a reused server remains untouched"
        );
    }
}
