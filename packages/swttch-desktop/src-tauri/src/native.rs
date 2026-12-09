use anyhow::Result;
use std::sync::atomic::{AtomicBool, Ordering};
static NATIVE_EVENT_LOOP: AtomicBool = AtomicBool::new(false);
pub fn set_native_event_loop() {
    NATIVE_EVENT_LOOP.store(true, Ordering::Relaxed);
}
async fn helper(arguments: &[&str]) -> Result<serde_json::Value> {
    let executable = if let Some(executable) = std::env::var_os("SWTTCH_NATIVE_HELPER") {
        std::path::PathBuf::from(executable)
    } else {
        let executable = std::env::current_exe()?;
        let directory = executable
            .parent()
            .ok_or_else(|| anyhow::anyhow!("Missing native helper directory"))?;
        let bundled = directory.join("bundle/macos/Swttch.app/Contents/MacOS/swttch-desktop");
        let bare = directory.join(if cfg!(windows) {
            "swttch-desktop.exe"
        } else {
            "swttch-desktop"
        });
        if cfg!(target_os = "macos") && bundled.is_file() {
            bundled
        } else if bare.is_file() {
            bare
        } else {
            anyhow::bail!(
                "Build the native folder picker first: bash ./scripts/build.sh tauri-dev-build"
            );
        }
    };
    let output = tokio::time::timeout(
        std::time::Duration::from_secs(300),
        crate::util::background_command(executable)
            .args(arguments)
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| anyhow::anyhow!("File selection timed out."))??;
    if !output.status.success() {
        anyhow::bail!("Could not open the native folder picker.");
    }
    Ok(serde_json::from_slice(&output.stdout)?)
}
pub async fn select_directory() -> Result<Option<String>> {
    if !NATIVE_EVENT_LOOP.load(Ordering::Relaxed) {
        return Ok(serde_json::from_value(
            helper(&["--select-directory"]).await?,
        )?);
    }
    Ok(rfd::AsyncFileDialog::new()
        .set_title("프로젝트 폴더 선택")
        .pick_folder()
        .await
        .map(|file| file.path().to_string_lossy().into_owned()))
}
pub async fn pick_files(mode: &str, multiple: bool) -> Result<Vec<String>> {
    if !matches!(mode, "files" | "folders") {
        anyhow::bail!("Invalid file selection mode.");
    }
    if !NATIVE_EVENT_LOOP.load(Ordering::Relaxed) {
        return Ok(serde_json::from_value(
            helper(&[
                "--pick-files",
                mode,
                if multiple { "multiple" } else { "single" },
            ])
            .await?,
        )?);
    }
    let dialog = rfd::AsyncFileDialog::new().set_title("Swttch");
    let files = match (mode, multiple) {
        ("folders", true) => dialog.pick_folders().await,
        ("folders", false) => dialog.pick_folder().await.map(|file| vec![file]),
        (_, true) => dialog.pick_files().await,
        (_, false) => dialog.pick_file().await.map(|file| vec![file]),
    };
    Ok(files
        .unwrap_or_default()
        .into_iter()
        .map(|file| file.path().to_string_lossy().into_owned())
        .collect())
}
pub fn pick_files_sync(mode: &str, multiple: bool) -> Vec<String> {
    let dialog = rfd::FileDialog::new().set_title("Swttch");
    let paths = match (mode, multiple) {
        ("folders", true) => dialog.pick_folders(),
        ("folders", false) => dialog.pick_folder().map(|path| vec![path]),
        (_, true) => dialog.pick_files(),
        (_, false) => dialog.pick_file().map(|path| vec![path]),
    };
    paths
        .unwrap_or_default()
        .into_iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect()
}
pub fn open_external(url: &url::Url) {
    if matches!(url.scheme(), "http" | "https") {
        let _ = open::that_detached(url.as_str());
    }
}
