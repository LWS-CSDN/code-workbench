use crate::{service::Service, session_sync};
use anyhow::{bail, Context, Result};
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use std::{
    io::{Read, Write},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
pub async fn rename(
    service: &Arc<Service>,
    uid: &str,
    title: &str,
    working_dir: &str,
) -> Result<()> {
    if uuid::Uuid::parse_str(uid).is_err() {
        bail!("세션 UID를 확인해 주세요.");
    }
    if title.trim().is_empty() || title.contains(['\r', '\n']) || title.encode_utf16().count() > 512
    {
        bail!("세션 제목은 줄바꿈 없이 512자 이내로 입력해 주세요.");
    }
    let row = session_sync::sync(service, uid).await?;
    let src = row["src"]
        .as_str()
        .context("Missing session source")?
        .to_owned();
    let title = title.to_owned();
    let working_dir = working_dir.to_owned();
    let uid = uid.to_owned();
    tokio::task::spawn_blocking(move || -> Result<()> {
        if crate::source_parser::scan(std::path::Path::new(&src), true, None)?.2["customTitle"]
            == title
        {
            return Ok(());
        }
        let pair = native_pty_system().openpty(PtySize {
            rows: 30,
            cols: 120,
            pixel_width: 0,
            pixel_height: 0,
        })?;
        let mut command = CommandBuilder::new(
            std::env::var("SWTTCH_CLAUDE_BIN").unwrap_or_else(|_| "claude".into()),
        );
        command.args([
            "--resume",
            &uid,
            "--name",
            &title,
            "--safe-mode",
            "--permission-mode",
            "dontAsk",
            "--tools",
            "",
            "--strict-mcp-config",
            "--mcp-config",
            "{\"mcpServers\":{}}",
        ]);
        command.cwd(&working_dir);
        command.env("TERM", "xterm-256color");
        command.env("PATH", crate::util::command_path());
        command.env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1");
        command.env_remove("CLAUDECODE");
        command.env_remove("CLAUDE_CODE_SKIP_PROMPT_HISTORY");
        let mut child = pair.slave.spawn_command(command)?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader()?;
        let writer = Arc::new(Mutex::new(pair.master.take_writer()?));
        let dsr = writer.clone();
        let failed = Arc::new(AtomicBool::new(false));
        let failure = failed.clone();
        std::thread::spawn(move || {
            let mut bytes = [0; 4096];
            let mut output = String::new();
            while let Ok(n) = reader.read(&mut bytes) {
                if n == 0 {
                    break;
                }
                output.push_str(&String::from_utf8_lossy(&bytes[..n]));
                if output.contains("\u{1b}[6n") {
                    let _ = dsr.lock().unwrap().write_all(b"\x1b[1;1R");
                    output = output.replace("\u{1b}[6n", "");
                }
                if output.contains("\u{1b}[c") {
                    let _ = dsr.lock().unwrap().write_all(b"\x1b[?1;2c");
                    output = output.replace("\u{1b}[c", "");
                }
                if output.contains("trust this folder") {
                    failure.store(true, Ordering::Relaxed);
                }
                if output.len() > 16000 {
                    output = String::from_utf8_lossy(&output.as_bytes()[output.len() - 8000..])
                        .into_owned();
                }
            }
        });
        let started = Instant::now();
        let mut renamed = false;
        while started.elapsed() < Duration::from_secs(30) {
            if let Ok((_, _, tail)) =
                crate::source_parser::scan(std::path::Path::new(&src), true, None)
            {
                if tail["customTitle"] == title {
                    renamed = true;
                    break;
                }
            }
            if failed.load(Ordering::Relaxed) || child.try_wait()?.is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = child.kill();
        let _ = child.wait();
        if !renamed {
            bail!("CLI 이름 변경을 확인하지 못했습니다.");
        }
        Ok(())
    })
    .await?
}
