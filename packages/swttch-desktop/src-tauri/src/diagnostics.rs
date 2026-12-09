use serde_json::{json, Value};
use std::{
    io::Write,
    path::PathBuf,
    sync::atomic::{AtomicBool, AtomicU8, Ordering},
    time::Instant,
};
pub struct Diagnostics {
    path: PathBuf,
    enabled: AtomicBool,
    minimum: AtomicU8,
}
impl Diagnostics {
    pub fn new(home: &std::path::Path) -> Self {
        Self {
            path: home.join("desktop-diagnostics.jsonl"),
            enabled: AtomicBool::new(false),
            minimum: AtomicU8::new(1),
        }
    }
    pub fn configure(&self, settings: &Value) {
        self.enabled
            .store(settings["debugMode"] == true, Ordering::Relaxed);
        self.minimum.store(
            level(settings["logLevel"].as_str().unwrap_or("info")),
            Ordering::Relaxed,
        );
    }
    fn log(&self, name: &str, mut fields: Value) {
        if !self.enabled.load(Ordering::Relaxed)
            || level(name) < self.minimum.load(Ordering::Relaxed)
        {
            return;
        }
        fields["level"] = json!(name);
        fields["time"] =
            json!(chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true));
        let mut options = std::fs::OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        if let Ok(mut file) = options.open(&self.path) {
            let _ = writeln!(file, "{fields}");
        }
    }
    pub fn start(&self, method: &str, path: &str) -> Option<Instant> {
        if !self.enabled.load(Ordering::Relaxed) {
            return None;
        }
        self.log(
            "debug",
            json!({"method":method,"path":path,"event":"request"}),
        );
        Some(Instant::now())
    }
    pub fn finish(&self, started: Option<Instant>, method: &str, path: &str, status: u16) {
        if let Some(started) = started {
            self.log(if status>=500{"error"}else if status>=400{"warn"}else{"info"},json!({"method":method,"path":path,"event":"response","status":status,"durationMs":started.elapsed().as_millis()}));
        }
    }
}
fn level(name: &str) -> u8 {
    match name {
        "debug" => 0,
        "warn" => 2,
        "error" => 3,
        _ => 1,
    }
}
