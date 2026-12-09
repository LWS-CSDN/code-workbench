use anyhow::{bail, Context, Result};
use hmac::{Hmac, Mac};
use rand::RngCore;
use sha2::Sha256;
use std::{fs::OpenOptions, io::Write, path::Path};

pub fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
pub fn command_path() -> std::ffi::OsString {
    let inherited = std::env::var_os("PATH").unwrap_or_default();
    let mut paths = std::env::split_paths(&inherited).collect::<Vec<_>>();
    if let Some(home) = dirs::home_dir() {
        for path in [
            home.join(".local/bin"),
            home.join(".npm-global/bin"),
            home.join(".cargo/bin"),
        ] {
            if !paths.contains(&path) {
                paths.push(path);
            }
        }
    }
    #[cfg(target_os = "macos")]
    for path in ["/opt/homebrew/bin", "/usr/local/bin"] {
        let path = std::path::PathBuf::from(path);
        if !paths.contains(&path) {
            paths.push(path);
        }
    }
    std::env::join_paths(paths).unwrap_or(inherited)
}
pub fn random_hex(bytes: usize) -> String {
    let mut data = vec![0; bytes];
    rand::thread_rng().fill_bytes(&mut data);
    hex::encode(data)
}
pub fn private_write(path: &Path, bytes: &[u8], exclusive: bool) -> Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create(true);
    if exclusive {
        options.create_new(true);
    } else {
        options.truncate(true);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(())
}
pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        private_write(&tmp, bytes, true)?;
        std::fs::rename(&tmp, path)?;
        #[cfg(unix)]
        {
            std::fs::File::open(path.parent().context("Missing parent directory")?)?.sync_all()?;
        }
        Ok(())
    })();
    if tmp.exists() {
        let _ = std::fs::remove_file(tmp);
    }
    result
}
pub fn control_token(home: &Path) -> Result<String> {
    std::fs::create_dir_all(home)?;
    let path = home.join("auth-secret");
    if !path.exists() {
        let _ = private_write(&path, random_hex(32).as_bytes(), true);
    }
    let secret = std::fs::read_to_string(path)?;
    let secret = secret.trim();
    if secret.len() != 64
        || !secret
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        bail!("로컬 런타임 인증 파일을 읽을 수 없습니다.");
    }
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes())?;
    mac.update(b"ccg-auth");
    Ok(hex::encode(mac.finalize().into_bytes()))
}
pub fn session_url(path: &str, uid: Option<&str>, pair: &str, port: u16) -> Result<String> {
    if !Path::new(path).is_absolute() || path.trim().is_empty() {
        bail!("세션 URL에는 절대 경로 workingDir가 필요합니다.");
    }
    if uid.is_some_and(|id| !valid_session_id(id)) {
        bail!("올바른 세션을 선택해 주세요.");
    }
    if pair.is_empty() {
        bail!("세션 인증 코드를 받지 못했습니다.");
    }
    let mut url = url::Url::parse(&format!(
        "http://localhost:{port}/sessions/{}",
        uid.unwrap_or("new")
    ))?;
    url.query_pairs_mut()
        .append_pair("workingDir", path)
        .append_pair("pair", pair)
        .append_pair("is_desktop", "1");
    Ok(url.into())
}
pub fn valid_session_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

/// Spawn background helpers without allocating a Windows console window.
pub fn background_command(program: impl AsRef<std::ffi::OsStr>) -> tokio::process::Command {
    let command = tokio::process::Command::new(program);
    #[cfg(windows)]
    let command = {
        let mut command = command;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        command
    };
    command
}
