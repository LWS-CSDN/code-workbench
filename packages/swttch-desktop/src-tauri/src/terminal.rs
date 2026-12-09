use crate::util::now;
use anyhow::{bail, Context, Result};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    io::{Read, Write},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::broadcast;
struct Data {
    cols: u16,
    rows: u16,
    exited: bool,
    exit_code: Option<u32>,
    sequence: u64,
    bytes: usize,
    buffer: VecDeque<Value>,
    listeners: usize,
    detached_at: i64,
}
struct Terminal {
    id: String,
    owner: String,
    project_id: i64,
    path: String,
    title: String,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    writer: Mutex<Box<dyn Write + Send>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    data: Mutex<Data>,
    events: broadcast::Sender<Value>,
}
#[derive(Clone, Default)]
pub struct Terminals {
    rows: Arc<Mutex<HashMap<String, Arc<Terminal>>>>,
}
impl Terminal {
    fn metadata(&self) -> Value {
        let row = self.data.lock().unwrap();
        json!({"id":self.id,"projectId":self.project_id,"projectPath":self.path,"title":self.title,"cols":row.cols,"rows":row.rows,"exited":row.exited,"exitCode":row.exit_code})
    }
    fn emit(&self, mut value: Value) {
        let mut row = self.data.lock().unwrap();
        row.sequence += 1;
        value["sequence"] = json!(row.sequence);
        row.bytes += value.to_string().len();
        row.buffer.push_back(value.clone());
        while row.bytes > 1024 * 1024 && row.buffer.len() > 1 {
            row.bytes -= row.buffer.pop_front().unwrap().to_string().len();
        }
        let _ = self.events.send(value);
    }
}
impl Terminals {
    pub fn start_cleanup(&self) {
        let weak = Arc::downgrade(&self.rows);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(1)).await;
                let Some(rows) = weak.upgrade() else { break };
                let mut rows = rows.lock().unwrap();
                let expired = rows
                    .iter()
                    .filter_map(|(id, row)| {
                        let data = row.data.lock().unwrap();
                        (data.listeners == 0 && now() - data.detached_at >= 30000)
                            .then_some(id.clone())
                    })
                    .collect::<Vec<_>>();
                for id in expired {
                    if let Some(row) = rows.remove(&id) {
                        let _ = row.killer.lock().unwrap().kill();
                    }
                }
            }
        });
    }
    fn owned(&self, id: &str, owner: &str) -> Result<Arc<Terminal>> {
        self.rows
            .lock()
            .unwrap()
            .get(id)
            .filter(|row| row.owner == owner)
            .cloned()
            .context("터미널을 찾을 수 없습니다.")
    }
    pub fn create(&self, owner: &str, project: &Value) -> Result<Value> {
        let mut rows = self.rows.lock().unwrap();
        if rows.values().filter(|row| row.owner == owner).count() >= 32 {
            bail!("열린 터미널을 닫은 뒤 다시 시도해 주세요.");
        }
        let shell = if cfg!(windows) {
            std::env::var("ComSpec").unwrap_or_else(|_| "cmd.exe".into())
        } else {
            std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into())
        };
        let path = project["path"].as_str().context("Missing project path")?;
        let pair = native_pty_system().openpty(PtySize {
            rows: 24,
            cols: 80,
            pixel_width: 0,
            pixel_height: 0,
        })?;
        let mut command = CommandBuilder::new(&shell);
        command.env("PATH", crate::util::command_path());
        if !cfg!(windows) {
            command.arg("-l");
        }
        command.cwd(path);
        command.env("TERM", "xterm-256color");
        command.env_remove("CLAUDECODE");
        let mut child = pair.slave.spawn_command(command)?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader()?;
        let writer = pair.master.take_writer()?;
        let killer = child.clone_killer();
        let (events, _) = broadcast::channel(2048);
        let row = Arc::new(Terminal {
            id: uuid::Uuid::new_v4().to_string(),
            owner: owner.into(),
            project_id: project["id"].as_i64().context("Missing project ID")?,
            path: path.into(),
            title: std::path::Path::new(&shell)
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into(),
            master: Mutex::new(Some(pair.master)),
            writer: Mutex::new(writer),
            killer: Mutex::new(killer),
            data: Mutex::new(Data {
                cols: 80,
                rows: 24,
                exited: false,
                exit_code: None,
                sequence: 0,
                bytes: 0,
                buffer: VecDeque::new(),
                listeners: 0,
                detached_at: now(),
            }),
            events,
        });
        rows.insert(row.id.clone(), row.clone());
        let output = row.clone();
        let reader_thread = std::thread::spawn(move || {
            let mut chunk = [0; 8192];
            let mut pending = Vec::new();
            while let Ok(length) = reader.read(&mut chunk) {
                if length == 0 {
                    break;
                }
                pending.extend_from_slice(&chunk[..length]);
                loop {
                    match std::str::from_utf8(&pending) {
                        Ok(text) => {
                            if !text.is_empty() {
                                output.emit(json!({"type":"data","data":text}));
                            }
                            pending.clear();
                            break;
                        }
                        Err(error) => {
                            let valid = error.valid_up_to();
                            if valid > 0 {
                                output.emit(json!({"type":"data","data":std::str::from_utf8(&pending[..valid]).unwrap()}));
                            }
                            if let Some(length) = error.error_len() {
                                output.emit(json!({"type":"data","data":"\u{fffd}"}));
                                pending.drain(..valid + length);
                            } else {
                                pending.drain(..valid);
                                break;
                            }
                        }
                    }
                }
            }
            if !pending.is_empty() {
                output.emit(json!({"type":"data","data":String::from_utf8_lossy(&pending)}));
            }
        });
        let exited = row.clone();
        std::thread::spawn(move || {
            let status = child.wait();
            // ConPTY keeps its output pipe open until the pseudo-console is closed.
            // Keep the reader draining concurrently while ClosePseudoConsole flushes.
            #[cfg(windows)]
            {
                let master = exited.master.lock().unwrap().take();
                drop(master);
            }
            let _ = reader_thread.join();
            let code = status.map(|s| s.exit_code()).unwrap_or(1);
            {
                let mut row = exited.data.lock().unwrap();
                row.exited = true;
                row.exit_code = Some(code);
            }
            exited.emit(json!({"type":"exit","exitCode":code}));
        });
        Ok(row.metadata())
    }
    pub fn get(&self, id: &str, owner: &str) -> Option<Value> {
        self.owned(id, owner).ok().map(|row| row.metadata())
    }
    pub fn input(&self, id: &str, owner: &str, data: &Value) -> Result<()> {
        let row = self.owned(id, owner)?;
        if row.data.lock().unwrap().exited {
            bail!("종료된 터미널입니다.");
        }
        let text = data
            .as_str()
            .filter(|s| s.len() <= 8192)
            .context("터미널 입력을 확인해 주세요.")?;
        let mut writer = row.writer.lock().unwrap();
        writer.write_all(text.as_bytes())?;
        writer.flush()?;
        Ok(())
    }
    pub fn resize(&self, id: &str, owner: &str, cols: &Value, rows: &Value) -> Result<()> {
        let cols = cols
            .as_u64()
            .filter(|n| (2..=500).contains(n))
            .context("터미널 크기를 확인해 주세요.")? as u16;
        let rows = rows
            .as_u64()
            .filter(|n| (2..=500).contains(n))
            .context("터미널 크기를 확인해 주세요.")? as u16;
        let terminal = self.owned(id, owner)?;
        let mut data = terminal.data.lock().unwrap();
        if !data.exited {
            if let Some(master) = terminal.master.lock().unwrap().as_ref() {
                master.resize(PtySize {
                    cols,
                    rows,
                    pixel_width: 0,
                    pixel_height: 0,
                })?;
            }
        }
        data.cols = cols;
        data.rows = rows;
        Ok(())
    }
    pub fn remove(&self, id: &str, owner: &str) -> Result<()> {
        let row = self.owned(id, owner)?;
        self.rows.lock().unwrap().remove(id);
        if !row.data.lock().unwrap().exited {
            let _ = row.killer.lock().unwrap().kill();
        }
        Ok(())
    }
    pub fn stop(&self) {
        let rows = std::mem::take(&mut *self.rows.lock().unwrap());
        for row in rows.values() {
            let _ = row.killer.lock().unwrap().kill();
        }
    }
    pub fn subscribe(
        &self,
        id: &str,
        owner: &str,
        sequence: u64,
    ) -> Result<(Subscription, broadcast::Receiver<Value>, Vec<Value>)> {
        let row = self.owned(id, owner)?;
        let receiver = row.events.subscribe();
        let replay = {
            let mut data = row.data.lock().unwrap();
            data.listeners += 1;
            data.buffer
                .iter()
                .filter(|v| v["sequence"].as_u64().unwrap_or(0) > sequence)
                .cloned()
                .collect()
        };
        Ok((Subscription(row), receiver, replay))
    }
}
pub struct Subscription(Arc<Terminal>);
impl Drop for Subscription {
    fn drop(&mut self) {
        let mut data = self.0.data.lock().unwrap();
        data.listeners = data.listeners.saturating_sub(1);
        if data.listeners == 0 {
            data.detached_at = now();
        }
    }
}
