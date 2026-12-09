use anyhow::{bail, Context, Result};
use futures_util::StreamExt;
use semver::Version;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::Read,
    path::{Component, Path, PathBuf},
    time::Duration,
};

const MAX_DOWNLOAD: usize = 64 * 1024 * 1024;
const MAX_EXPANDED: u64 = 256 * 1024 * 1024;
const LATEST: &str = "https://api.github.com/repos/Swttch/swttch/releases/latest";

struct Asset {
    version: Version,
    url: String,
    digest: String,
}
fn parse_version(value: &str) -> Result<Version> {
    let version = Version::parse(value.trim_start_matches('v'))?;
    if !version.pre.is_empty() || !version.build.is_empty() {
        bail!("Only stable plugin releases are supported");
    }
    Ok(version)
}
fn release_asset(release: &Value) -> Result<Asset> {
    if release["draft"] == true || release["prerelease"] == true {
        bail!("Not a stable release");
    }
    let tag = release["tag_name"]
        .as_str()
        .context("Missing plugin release tag")?;
    let version = parse_version(tag)?;
    let filename = format!("claude-code-gui-standalone-{tag}.tgz");
    let asset = release["assets"]
        .as_array()
        .context("Missing plugin release assets")?
        .iter()
        .find(|asset| asset["name"].as_str() == Some(&filename))
        .context("Missing standalone plugin runtime")?;
    let url = asset["browser_download_url"]
        .as_str()
        .context("Missing plugin download URL")?;
    if url != format!("https://github.com/Swttch/swttch/releases/download/{tag}/{filename}") {
        bail!("Unexpected plugin release asset URL");
    }
    let digest = asset["digest"]
        .as_str()
        .and_then(|v| v.strip_prefix("sha256:"))
        .context("Missing plugin SHA-256 digest")?;
    if digest.len() != 64 || !digest.bytes().all(|v| v.is_ascii_hexdigit()) {
        bail!("Invalid plugin SHA-256 digest");
    }
    Ok(Asset {
        version,
        url: url.into(),
        digest: digest.to_ascii_lowercase(),
    })
}
pub fn reject(path: &Path, reason: &str) {
    let _ = std::fs::write(
        path.join(".rejected.json"),
        json!({"error": reason}).to_string(),
    );
}
fn complete(path: &Path) -> bool {
    if path.join(".rejected.json").exists() {
        return false;
    }
    path.join("backend.mjs").is_file()
        && path.join("webview/index.html").is_file()
        && path.join(".ready.json").is_file()
}
fn install_archive(root: &Path, asset: &Asset, bytes: &[u8]) -> Result<PathBuf> {
    if bytes.len() > MAX_DOWNLOAD || hex::encode(Sha256::digest(bytes)) != asset.digest {
        bail!("Plugin runtime checksum mismatch");
    }
    std::fs::create_dir_all(root)?;
    let target = root.join(asset.version.to_string());
    if complete(&target) {
        return Ok(target);
    }
    let stage = root.join(format!(".staging-{}", crate::util::random_hex(12)));
    std::fs::create_dir(&stage)?;
    let result = (|| -> Result<()> {
        let reader = flate2::read::GzDecoder::new(bytes);
        let mut archive = tar::Archive::new(reader.take(MAX_EXPANDED + 1024 * 1024));
        let mut total = 0u64;
        let mut count = 0usize;
        for entry in archive.entries()? {
            let mut entry = entry?;
            let path = entry.path()?.into_owned();
            if path
                .components()
                .any(|c| !matches!(c, Component::Normal(_) | Component::CurDir))
            {
                bail!("Unsafe plugin archive path");
            }
            if !entry.header().entry_type().is_file() && !entry.header().entry_type().is_dir() {
                bail!("Unsupported plugin archive entry");
            }
            total = total
                .checked_add(entry.size())
                .context("Plugin archive size overflow")?;
            count += 1;
            if total > MAX_EXPANDED || count > 20_000 {
                bail!("Plugin archive exceeds resource limits");
            }
            if path == Path::new(".ready.json") {
                bail!("Reserved plugin archive path");
            }
            if !entry.unpack_in(&stage)? {
                bail!("Plugin archive escapes its staging directory");
            }
        }
        if !stage.join("backend.mjs").is_file() || !stage.join("webview/index.html").is_file() {
            bail!("Incomplete plugin runtime");
        }
        std::fs::write(
            stage.join(".ready.json"),
            serde_json::to_vec(
                &json!({"version":asset.version.to_string(),"sha256":asset.digest}),
            )?,
        )?;
        if target.exists() {
            std::fs::remove_dir_all(&target)?;
        }
        std::fs::rename(&stage, &target)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&stage);
    }
    result?;
    Ok(target)
}
fn newest_cached(root: &Path, minimum: &Version) -> Option<(Version, PathBuf)> {
    std::fs::read_dir(root)
        .ok()?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let version = parse_version(&entry.file_name().to_string_lossy()).ok()?;
            if version < *minimum || !complete(&entry.path()) {
                return None;
            }
            Some((version, entry.path()))
        })
        .max_by(|a, b| a.0.cmp(&b.0))
}
async fn fetch_update(root: &Path, current: &Version) -> Result<Option<(Version, PathBuf)>> {
    let client = reqwest::Client::builder()
        .user_agent(concat!("Swttch-Desktop/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(20))
        .build()?;
    let response = client.get(LATEST).send().await?.error_for_status()?;
    if response
        .content_length()
        .is_some_and(|size| size > 2 * 1024 * 1024)
    {
        bail!("Plugin release metadata exceeds limit");
    }
    let mut stream = response.bytes_stream();
    let mut metadata = Vec::new();
    while let Some(bytes) = stream.next().await {
        let bytes = bytes?;
        if metadata.len() + bytes.len() > 2 * 1024 * 1024 {
            bail!("Plugin metadata exceeds limit");
        }
        metadata.extend_from_slice(&bytes);
    }
    let asset = release_asset(&serde_json::from_slice(&metadata)?)?;
    if asset.version <= *current {
        return Ok(None);
    }
    if root
        .join(asset.version.to_string())
        .join(".rejected.json")
        .exists()
    {
        bail!("This plugin release previously failed startup");
    }
    let response = client.get(&asset.url).send().await?.error_for_status()?;
    if response
        .content_length()
        .is_some_and(|size| size > MAX_DOWNLOAD as u64)
    {
        bail!("Plugin download exceeds limit");
    }
    let mut stream = response.bytes_stream();
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        if bytes.len() + chunk.len() > MAX_DOWNLOAD {
            bail!("Plugin download exceeds limit");
        }
        bytes.extend_from_slice(&chunk);
    }
    let root = root.to_path_buf();
    let version = asset.version.clone();
    let path =
        tokio::task::spawn_blocking(move || install_archive(&root, &asset, &bytes)).await??;
    Ok(Some((version, path)))
}

/// Resolve a bundled runtime to the newest verified plugin cache. Never restart a running backend.
/// Development/reference hosts opt in by supplying the bundle manifest; tests never access the network.
pub async fn resolve(home: &Path, backend: PathBuf, webview: PathBuf) -> (PathBuf, PathBuf) {
    if std::env::var("SWTTCH_PLUGIN_AUTO_UPDATE").is_ok_and(|v| v == "0") {
        return (backend, webview);
    }
    let Some(parent) = backend.parent() else {
        return (backend, webview);
    };
    let manifest: Value = std::fs::read(parent.join("manifest.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(Value::Null);
    let Some(bundled) = manifest["pluginVersion"]
        .as_str()
        .and_then(|v| parse_version(v).ok())
    else {
        return (backend, webview);
    };
    let root = home.join("plugin-runtime");
    let cached = newest_cached(&root, &bundled);
    let current = cached.as_ref().map(|c| &c.0).unwrap_or(&bundled).clone();
    let last: Value = std::fs::read(root.join("status.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(Value::Null);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let check_due = last["checkedAt"]
        .as_u64()
        .is_none_or(|last| now.saturating_sub(last) >= 6 * 60 * 60);
    let mut selected = cached;
    if check_due {
        let result =
            tokio::time::timeout(Duration::from_secs(25), fetch_update(&root, &current)).await;
        let mut error = None;
        match result {
            Ok(Ok(Some(update))) => selected = Some(update),
            Ok(Ok(None)) => {}
            Ok(Err(e)) => error = Some(e.to_string()),
            Err(_) => error = Some("Plugin update check timed out".into()),
        }
        let _ = std::fs::create_dir_all(&root);
        let _ = std::fs::write(root.join("status.json"), json!({"checkedAt":now,"version":selected.as_ref().map(|s|s.0.to_string()).unwrap_or(current.to_string()),"error":error}).to_string());
        if let Some(error) = error {
            eprintln!("Plugin update: {error}; keeping the available runtime");
        }
    }
    match selected {
        Some((_, path)) => (path.clone(), path.join("webview")),
        None => (backend, webview),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn only_official_stable_digest_verified_runtime_assets_are_selected() {
        let release = json!({"tag_name":"v0.39.2", "prerelease":false, "draft":false,"assets":[{"name":"claude-code-gui-standalone-v0.39.2.tgz","browser_download_url":"https://github.com/Swttch/swttch/releases/download/v0.39.2/claude-code-gui-standalone-v0.39.2.tgz","digest":format!("sha256:{}", "a".repeat(64))}]});
        assert_eq!(
            release_asset(&release).unwrap().version.to_string(),
            "0.39.2"
        );
        let mut bad = release.clone();
        bad["assets"][0]["browser_download_url"] = json!("https://example.com/runtime.tgz");
        assert!(release_asset(&bad).is_err());
        let mut bad = release.clone();
        bad["assets"][0]["digest"] = json!("");
        assert!(release_asset(&bad).is_err());
        let mut bad = release;
        bad["prerelease"] = json!(true);
        assert!(release_asset(&bad).is_err());
    }
    #[test]
    fn updates_compare_versions_numerically() {
        assert!(parse_version("v0.40.0").unwrap() > parse_version("0.39.12").unwrap());
        assert!(parse_version("v0.39.2-beta.1").is_err());
        assert!(parse_version("../../arbitrary").is_err());
    }
    #[test]
    fn valid_update_installs_backend_webview_and_an_immutable_completion_marker() {
        let home = std::env::temp_dir().join(format!(
            "swttch-runtime-valid-{}",
            crate::util::random_hex(8)
        ));
        std::fs::create_dir_all(&home).unwrap();
        let encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        let mut archive = tar::Builder::new(encoder);
        for (path, bytes) in [
            ("backend.mjs", "new backend"),
            ("webview/index.html", "new webview"),
        ] {
            let mut header = tar::Header::new_gnu();
            header.set_size(bytes.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            archive
                .append_data(&mut header, path, bytes.as_bytes())
                .unwrap();
        }
        let bytes = archive.into_inner().unwrap().finish().unwrap();
        let asset = Asset {
            version: parse_version("0.39.2").unwrap(),
            url: String::new(),
            digest: hex::encode(sha2::Sha256::digest(&bytes)),
        };
        let path = install_archive(&home, &asset, &bytes).unwrap();
        assert_eq!(
            std::fs::read_to_string(path.join("backend.mjs")).unwrap(),
            "new backend"
        );
        assert_eq!(
            std::fs::read_to_string(path.join("webview/index.html")).unwrap(),
            "new webview"
        );
        assert!(path.join(".ready.json").is_file());
        std::fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn rejected_runtime_is_not_reselected_or_downgraded() {
        let root =
            std::env::temp_dir().join(format!("swttch-rejected-{}", crate::util::random_hex(8)));
        let old = root.join("0.39.1");
        let bad = root.join("0.39.2");
        for path in [&old, &bad] {
            std::fs::create_dir_all(path.join("webview")).unwrap();
            std::fs::write(path.join("backend.mjs"), "backend").unwrap();
            std::fs::write(path.join("webview/index.html"), "chat").unwrap();
            std::fs::write(path.join(".ready.json"), "{}").unwrap();
        }
        reject(&bad, "startup failed");
        assert_eq!(
            newest_cached(&root, &parse_version("0.39.0").unwrap())
                .unwrap()
                .1,
            old
        );
        assert!(newest_cached(&root, &parse_version("0.40.0").unwrap()).is_none());
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn corrupt_update_never_replaces_the_previous_runtime() {
        let home = std::env::temp_dir().join(format!(
            "swttch-runtime-test-{}",
            crate::util::random_hex(8)
        ));
        std::fs::create_dir_all(&home).unwrap();
        let old = home.join("0.39.1");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("backend.mjs"), "previous").unwrap();
        let asset = Asset {
            version: parse_version("0.39.2").unwrap(),
            url: String::new(),
            digest: "a".repeat(64),
        };
        assert!(install_archive(&home, &asset, b"corrupt").is_err());
        assert_eq!(
            std::fs::read_to_string(old.join("backend.mjs")).unwrap(),
            "previous"
        );
        assert!(!home.join("0.39.2").exists());
        std::fs::remove_dir_all(home).unwrap();
    }
}
