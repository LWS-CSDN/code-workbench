use std::{fs::{self, OpenOptions}, io::Write, path::{Path, PathBuf}, sync::{Mutex, MutexGuard}, time::Duration};
use semver::Version;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, State};
use tokio::sync::watch;

const RELEASE: &str = "https://api.github.com/repos/LWS-CSDN/code-workbench/releases/latest";
fn message(e: impl std::fmt::Display) -> String { e.to_string() }

#[derive(Clone)]
struct Asset { version: Version, url: String, size: u64, hash: [u8; 32] }
impl Asset {
    fn verify(&self, size: u64, hash: &[u8]) -> Result<(), String> {
        if self.size != size { return Err("Incomplete MSI download".into()); }
        if self.hash.as_slice() != hash { return Err("MSI SHA-256 mismatch".into()); }
        Ok(())
    }
}

fn select_release(data: &Value, current: &Version) -> Result<Option<Asset>, String> {
    if ["draft", "prerelease"].iter().any(|key| data[*key].as_bool() != Some(false)) {
        return Err("Expected a published stable release".into());
    }
    let tag = data["tag_name"].as_str().ok_or("Missing release tag")?;
    let version = Version::parse(tag.strip_prefix('v').unwrap_or(tag)).map_err(message)?;
    if !version.pre.is_empty() || !version.build.is_empty() {
        return Err("Expected a plain release version".into());
    }
    if !version.cmp_precedence(current).is_gt() { return Ok(None); }
    let name = format!("Code-Workbench-{version}-x64.msi");
    let asset = data["assets"].as_array().and_then(|items| items.iter().find(|item|
        item["name"] == name.as_str() && item["state"] == "uploaded")).ok_or("Missing release MSI")?;
    let size = asset["size"].as_u64().filter(|s| *s > 0).ok_or("Invalid MSI size")?;
    let digest = asset["digest"].as_str().and_then(|s| s.strip_prefix("sha256:")).ok_or("Missing MSI SHA-256")?;
    let mut hash = [0; 32];
    hex::decode_to_slice(digest, &mut hash).map_err(message)?;
    Ok(Some(Asset { version, size, hash, url: format!("https://github.com/LWS-CSDN/code-workbench/releases/download/{tag}/{name}") }))
}

struct Cached(PathBuf);
impl Drop for Cached {
    fn drop(&mut self) { let _ = fs::remove_file(&self.0); }
}

struct Inner {
    phase: &'static str,
    asset: Option<Asset>,
    received: u64,
    error: Option<String>,
    cached: Option<Cached>,
    transfer: Option<(watch::Sender<bool>, watch::Receiver<bool>)>,
}
impl Default for Inner {
    fn default() -> Self {
        Self { phase: "idle", asset: None, received: 0, error: None, cached: None, transfer: None }
    }
}
impl Inner {
    fn snapshot(&self) -> Value {
        let mut result = json!({"phase":self.phase, "received":self.received, "total":self.asset.as_ref().map_or(0, |a| a.size)});
        if let Some(a) = &self.asset { result["version"] = json!(a.version.to_string()); }
        if let Some(e) = &self.error { result["error"] = json!(e); }
        result
    }
    fn fail(&mut self, e: String) {
        self.phase = "error";
        self.error = Some(e);
        self.received = 0;
    }
    fn begin_download(&mut self) -> Result<(Asset, watch::Receiver<bool>, watch::Sender<bool>), String> {
        if !matches!(self.phase, "available" | "error") { return Err("Download unavailable".into()); }
        let asset = self.asset.clone().ok_or("Check for updates first")?;
        let (cancel, cancelled) = watch::channel(false);
        let (done, finished) = watch::channel(false);
        self.transfer = Some((cancel, finished));
        self.phase = "downloading";
        self.error = None;
        self.received = 0;
        Ok((asset, cancelled, done))
    }
    fn finish_download(&mut self, result: Result<Cached, String>, cancelled: bool) {
        self.transfer.take();
        if cancelled {
            self.received = 0;
            self.phase = "available";
            return;
        }
        match result {
            Ok(file) => { self.cached = Some(file); self.phase = "ready"; }
            Err(e) => self.fail(e),
        }
    }
}

#[derive(Default)]
pub struct Updater(Mutex<Inner>);
impl Updater {
    fn lock(&self) -> MutexGuard<'_, Inner> { self.0.lock().unwrap_or_else(|e| e.into_inner()) }
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().user_agent("Code-Workbench-Updater").https_only(true)
        .connect_timeout(Duration::from_secs(15)).read_timeout(Duration::from_secs(60)).build().map_err(message)
}

#[tauri::command]
pub fn update_status(state: State<'_, Updater>) -> Result<Value, String> { Ok(state.lock().snapshot()) }

#[tauri::command]
pub async fn check_update(app: AppHandle, state: State<'_, Updater>) -> Result<Value, String> {
    {
        let mut s = state.lock();
        if matches!(s.phase, "checking" | "downloading" | "installing" | "ready") { return Ok(s.snapshot()); }
        *s = Inner { phase: "checking", ..Inner::default() };
    }
    let result = async {
        let data = client()?.get(RELEASE).timeout(Duration::from_secs(30)).send().await.map_err(message)?
            .error_for_status().map_err(message)?.json::<Value>().await.map_err(message)?;
        select_release(&data, &app.package_info().version)
    }.await;
    let mut s = state.lock();
    match result {
        Ok(asset) => { s.phase = if asset.is_some() { "available" } else { "current" }; s.asset = asset; }
        Err(e) => s.fail(e),
    }
    Ok(s.snapshot())
}

async fn fetch(dir: &Path, asset: &Asset, state: &Updater) -> Result<Cached, String> {
    let response = client()?.get(&asset.url).send().await.map_err(message)?.error_for_status().map_err(message)?;
    save_response(response, dir, asset, state).await
}

async fn save_response(mut response: reqwest::Response, dir: &Path, asset: &Asset, state: &Updater) -> Result<Cached, String> {
    if response.content_length().is_some_and(|n| n != asset.size) { return Err("Unexpected MSI size".into()); }
    fs::create_dir_all(dir).map_err(message)?;
    let path = dir.join(format!("workbench-{}.part", uuid::Uuid::new_v4()));
    let file = OpenOptions::new().create_new(true).write(true).open(&path).map_err(message)?;
    let mut cached = Cached(path);
    // Declare the open handle after its cleanup guard so cancellation closes it first on Windows.
    let mut output = file;
    let mut hash = Sha256::new();
    let mut received = 0_u64;
    while let Some(chunk) = response.chunk().await.map_err(message)? {
        received = received.checked_add(chunk.len() as u64).filter(|n| *n <= asset.size).ok_or("Oversized MSI")?;
        output.write_all(&chunk).map_err(message)?;
        hash.update(&chunk);
        state.lock().received = received;
    }
    asset.verify(received, &hash.finalize())?;
    output.sync_all().map_err(message)?;
    drop(output);
    let ready = cached.0.with_extension("msi");
    fs::rename(&cached.0, &ready).map_err(message)?;
    cached.0 = ready;
    Ok(cached)
}

#[tauri::command]
pub async fn download_update(app: AppHandle, state: State<'_, Updater>) -> Result<Value, String> {
    let (asset, mut cancel, done) = state.lock().begin_download()?;
    let result = async {
        let dir = app.path().app_cache_dir().map_err(message)?.join("updates");
        tokio::select! { biased;
            _ = cancel.changed() => Err("Download cancelled".into()),
            result = fetch(&dir, &asset, &state) => result,
        }
    }.await;
    let mut s = state.lock();
    s.finish_download(result, *cancel.borrow());
    let _ = done.send(true);
    Ok(s.snapshot())
}

#[tauri::command]
pub async fn cancel_update(state: State<'_, Updater>) -> Result<Value, String> {
    let mut finished = {
        let s = state.lock();
        let Some((cancel, finished)) = &s.transfer else { return Ok(s.snapshot()); };
        let _ = cancel.send(true);
        finished.clone()
    };
    let _ = finished.changed().await;
    Ok(state.lock().snapshot())
}

// The helper holds the verified file open with FileShare.Read through msiexec's exit.
// Paths travel through Unicode environment variables, never through script interpolation.
#[cfg(windows)]
const INSTALL_HELPER: &str = r#"
$ErrorActionPreference = 'Stop'
$parent = [Diagnostics.Process]::GetProcessById([int]$env:WB_PARENT)
$file = [IO.File]::Open($env:WB_MSI, 'Open', 'Read', 'Read')
try {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $digest = [BitConverter]::ToString($sha.ComputeHash($file)).Replace('-', '') } finally { $sha.Dispose() }
    if ($file.Length -ne [long]$env:WB_SIZE -or $digest -ne $env:WB_HASH) { throw 'Cached MSI failed verification' }
    [Console]::Out.WriteLine('READY')
    [Console]::Out.Flush()
    $parent.WaitForExit()
    $restart = $true
    $log = [IO.Path]::ChangeExtension($env:WB_MSI, '.log')
    try {
        $installer = Start-Process -FilePath $env:WB_EXEC -ArgumentList ('/i "' + $env:WB_MSI + '" /qn /norestart /L*v "' + $log + '"') -PassThru -Wait
        if ($installer.ExitCode -notin 0, 1641, 3010) { throw ('Windows Installer: ' + $installer.ExitCode) }
    } catch {
        Add-Type -AssemblyName System.Windows.Forms
        [void][Windows.Forms.MessageBox]::Show(("更新失败。" + $_.Exception.Message + "`n日志：" + $log), 'Code Workbench')
    }
} finally {
    $file.Dispose()
    try { [IO.File]::Delete($env:WB_MSI) } finally {
        if ($restart) { Start-Process -FilePath $env:WB_APP -WorkingDirectory ([IO.Path]::GetDirectoryName($env:WB_APP)) }
    }
}
"#;

#[cfg(windows)]
async fn start_helper(path: &Path, asset: &Asset) -> Result<(), String> {
    use std::{os::windows::ffi::OsStringExt, process::Stdio};
    use tokio::io::{AsyncBufReadExt, BufReader};
    #[link(name = "kernel32")]
    extern "system" { fn GetSystemDirectoryW(buffer: *mut u16, size: u32) -> u32; }
    let mut buffer = vec![0u16; 32768];
    // The API writes at most the given capacity in UTF-16 code units.
    let n = unsafe { GetSystemDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) } as usize;
    if n == 0 || n >= buffer.len() { return Err("Cannot locate Windows system directory".into()); }
    let sys = PathBuf::from(std::ffi::OsString::from_wide(&buffer[..n]));
    use base64::Engine;
    let script: Vec<u8> = INSTALL_HELPER.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let encoded = base64::engine::general_purpose::STANDARD.encode(script);
    let mut child = tokio::process::Command::new(sys.join(r"WindowsPowerShell\v1.0\powershell.exe"))
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", &encoded])
        .current_dir(&sys).env("WB_EXEC", sys.join("msiexec.exe")).env("WB_MSI", path)
        .env("WB_APP", std::env::current_exe().map_err(message)?).env("WB_PARENT", std::process::id().to_string())
        .env("WB_SIZE", asset.size.to_string()).env("WB_HASH", hex::encode(asset.hash))
        .creation_flags(0x08000000).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(message)?;
    let mut line = String::new();
    let stdout = child.stdout.take().ok_or("Missing helper pipe")?;
    let mut reader = BufReader::new(stdout);
    let ready = tokio::time::timeout(Duration::from_secs(120), reader.read_line(&mut line)).await;
    if matches!(ready, Ok(Ok(_))) && line.trim() == "READY" { return Ok(()); }
    let _ = child.kill().await;
    Err("Installer helper could not verify or open the cached MSI".into())
}

#[cfg(not(windows))]
async fn start_helper(_: &Path, _: &Asset) -> Result<(), String> { Err("Windows is required".into()) }

#[tauri::command]
pub async fn install_update(app: AppHandle, state: State<'_, Updater>) -> Result<Value, String> {
    let (asset, path) = {
        let mut s = state.lock();
        if s.phase != "ready" { return Err("No verified MSI is ready".into()); }
        let asset = s.asset.clone().ok_or("Missing release metadata")?;
        let path = s.cached.as_ref().ok_or("Missing cached MSI")?.0.clone();
        s.phase = "installing";
        (asset, path)
    };
    if let Err(e) = start_helper(&path, &asset).await {
        let mut s = state.lock();
        s.cached.take();
        s.fail(e);
        return Ok(s.snapshot());
    }
    let snapshot = state.lock().snapshot();
    app.state::<super::ExitState>().quitting.store(true, std::sync::atomic::Ordering::SeqCst);
    app.state::<super::NativeHost>().0.stop().await;
    app.exit(0);
    Ok(snapshot)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release() -> Value {
        json!({"draft":false,"prerelease":false,"tag_name":"v0.4.10", "assets":[{"state":"uploaded", "name":"Code-Workbench-0.4.10-x64.msi", "size":3, "digest":format!("sha256:{}",hex::encode(Sha256::digest(b"abc"))), "browser_download_url":"https://example.invalid/wrong"}]})
    }

    #[test]
    fn newer_release_uses_fixed_url_and_requires_matching_asset_digest() {
        let current = Version::parse("0.4.9").unwrap();
        let mut data = release();
        let asset = select_release(&data, &current).unwrap().unwrap();
        assert_eq!(asset.url, "https://github.com/LWS-CSDN/code-workbench/releases/download/v0.4.10/Code-Workbench-0.4.10-x64.msi");
        assert!(select_release(&data, &asset.version).unwrap().is_none());
        data["assets"][0]["digest"] = json!("sha256:123");
        assert!(select_release(&data, &current).is_err());
        data["tag_name"] = json!("v1.0.0/other");
        assert!(select_release(&data, &current).is_err());
    }

    #[test]
    fn reject_draft_prerelease_and_non_plain_versions() {
        let current = Version::new(0, 4, 8);
        for flag in ["draft", "prerelease"] {
            let mut data = release();
            data[flag] = json!(true);
            assert!(select_release(&data, &current).is_err());
        }
        for suffix in ["-rc.1", "+build.5"] {
            let mut data = release();
            data["tag_name"] = json!(format!("v0.4.10{suffix}"));
            data["assets"][0]["name"] = json!(format!("Code-Workbench-0.4.10{suffix}-x64.msi"));
            assert!(select_release(&data, &current).is_err());
        }
    }

    #[test]
    fn truncated_and_corrupt_payloads_fail_verification() {
        let asset = select_release(&release(), &Version::new(0,4,8)).unwrap().unwrap();
        assert!(asset.verify(3, Sha256::digest(b"abc").as_slice()).is_ok());
        assert!(asset.verify(2, Sha256::digest(b"ab").as_slice()).is_err());
        assert!(asset.verify(3, Sha256::digest(b"abd").as_slice()).is_err());
    }

    #[tokio::test]
    async fn cancelling_partial_response_closes_and_removes_file() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let (release_socket, held) = tokio::sync::oneshot::channel::<()>();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0; 1024];
            socket.read(&mut request).await.unwrap();
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\na").await.unwrap();
            let _ = held.await;
        });
        let response = reqwest::Client::builder().no_proxy().build().unwrap().get(url).send().await.unwrap();
        let asset = select_release(&release(), &Version::new(0, 4, 8)).unwrap().unwrap();
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let state = Updater::default();
        {
            let download = save_response(response, &dir, &asset, &state);
            tokio::pin!(download);
            tokio::select! {
                _ = &mut download => panic!("partial stream finished"),
                _ = tokio::time::timeout(Duration::from_secs(5), async {
                    while state.lock().received != 1 { tokio::task::yield_now().await; }
                }) => assert_eq!(state.lock().received, 1),
            }
            assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        }
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        fs::remove_dir(dir).unwrap();
        drop(release_socket);
        server.await.unwrap();
    }

    #[test]
    fn cancel_and_failure_retain_candidate_for_retry() {
        let mut state = Inner::default();
        assert_eq!(state.snapshot(), json!({"phase":"idle","received":0,"total":0}));
        state.asset = select_release(&release(), &Version::new(0,4,8)).unwrap();
        state.phase = "available";
        let _ = state.begin_download().unwrap();
        assert!(state.begin_download().is_err());
        state.finish_download(Err("cancelled".into()), true);
        assert_eq!(state.snapshot()["phase"], "available");
        let _ = state.begin_download().unwrap();
        state.finish_download(Err("broken stream".into()), false);
        assert_eq!(state.snapshot()["error"], "broken stream");
        assert!(state.begin_download().is_ok());
    }
}
