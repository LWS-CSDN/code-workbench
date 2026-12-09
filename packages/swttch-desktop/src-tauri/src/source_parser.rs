use anyhow::Result;
use regex::Regex;
use serde_json::{json, Value};
use std::{
    fs::File,
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::Path,
    sync::LazyLock,
};
static COMMAND: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?s)<command-name>(.*?)</command-name>").unwrap());
static TAG_PAIR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]+>[^<]*</[^>]+>").unwrap());
static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]+>").unwrap());
static SPACE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());
fn title(text: &str) -> Option<String> {
    if let Some(captures) = COMMAND.captures(text) {
        let name = captures[1].trim().trim_start_matches('/');
        if !name.is_empty() {
            return Some(format!("/{name}"));
        }
    }
    let clean = TAG_PAIR.replace_all(text, "");
    let clean = TAG.replace_all(&clean, "");
    let clean = SPACE.replace_all(&clean, " ").trim().to_owned();
    if clean.is_empty() {
        None
    } else {
        Some(clean)
    }
}
fn filled(value: &Value) -> Option<String> {
    value
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .map(str::to_owned)
}
fn counted(kind: &str) -> bool {
    ["user", "assistant", "system", "progress", "attachment"].contains(&kind)
}
fn empty_tail() -> Value {
    json!({"lastTimestamp":null,"summary":null,"customTitle":null,"aiTitle":null,"lastPrompt":null})
}
pub fn scan(path: &Path, include_last: bool, alias: Option<&str>) -> Result<(Value, Value, Value)> {
    let mut head = json!({"createdAt":"","lastTimestamp":null,"title":null,"summary":null,"customTitle":null,"aiTitle":null,"lastPrompt":null,"messageCount":0,"hasUserOrAssistant":false,"isSidechain":false,"skipSession":false,"readToEnd":true});
    let mut gate = false;
    let mut first_timestamp = false;
    for line in BufReader::new(File::open(path)?).lines() {
        let line = line?;
        let Ok(entry) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let kind = entry["type"].as_str().unwrap_or("");
        if !first_timestamp && filled(&entry["timestamp"]).is_some() {
            head["createdAt"] = entry["timestamp"].clone();
            first_timestamp = true;
        }
        match kind {
            "summary" => {
                if head["summary"].is_null() {
                    if let Some(value) = entry["summary"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned)
                    {
                        head["summary"] = json!(value);
                    }
                }
                continue;
            }
            "custom-title" => {
                if let Some(value) = entry["customTitle"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
                {
                    head["customTitle"] = json!(value);
                }
                continue;
            }
            "ai-title" => {
                if let Some(value) = entry["aiTitle"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
                {
                    head["aiTitle"] = json!(value);
                }
                continue;
            }
            "last-prompt" => {
                if let Some(value) = entry["lastPrompt"].as_str().and_then(title) {
                    head["lastPrompt"] = json!(value);
                }
                continue;
            }
            _ => {}
        }
        if !counted(kind) {
            continue;
        }
        head["messageCount"] = json!(head["messageCount"].as_u64().unwrap() + 1);
        if filled(&entry["timestamp"]).is_some() {
            head["lastTimestamp"] = entry["timestamp"].clone();
        }
        if !gate && ["user", "assistant", "attachment", "system"].contains(&kind) {
            gate = true;
            head["isSidechain"] = json!(entry["isSidechain"] == true);
            if entry["isSidechain"] == true {
                head["skipSession"] = json!(true);
                head["readToEnd"] = json!(false);
                break;
            }
        }
        if ["user", "assistant"].contains(&kind) {
            head["hasUserOrAssistant"] = json!(true);
        }
        if kind == "user" && entry["isMeta"] != true && head["title"].is_null() {
            let content = &entry["message"]["content"];
            let text = content.as_str().or_else(|| {
                content
                    .as_array()
                    .and_then(|rows| rows.iter().rev().find(|r| r["type"] == "text"))
                    .and_then(|row| row["text"].as_str())
            });
            if let Some(value) = text.and_then(title) {
                head["title"] = json!(value);
                head["readToEnd"] = json!(false);
                break;
            }
        }
    }
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    let mut tail = empty_tail();
    for window in [65536_u64, 1048576, 8388608] {
        let length = size.min(window);
        file.seek(SeekFrom::Start(size - length))?;
        let mut bytes = vec![0; length as usize];
        file.read_exact(&mut bytes)?;
        tail = empty_tail();
        for line in String::from_utf8_lossy(&bytes).lines().rev() {
            let Ok(entry) = serde_json::from_str::<Value>(line) else {
                continue;
            };
            let kind = entry["type"].as_str().unwrap_or("");
            let key = match kind {
                "summary" => Some("summary"),
                "custom-title" => Some("customTitle"),
                "ai-title" => Some("aiTitle"),
                "last-prompt" => Some("lastPrompt"),
                _ => None,
            };
            if let Some(key) = key {
                if tail[key].is_null() {
                    let value = if key == "lastPrompt" {
                        entry[key].as_str().and_then(title)
                    } else {
                        entry[key]
                            .as_str()
                            .filter(|s| !s.is_empty())
                            .map(str::to_owned)
                    };
                    if let Some(value) = value {
                        tail[key] = json!(value);
                    }
                }
            } else if tail["lastTimestamp"].is_null()
                && counted(kind)
                && filled(&entry["timestamp"]).is_some()
            {
                tail["lastTimestamp"] = entry["timestamp"].clone();
            }
        }
        if !tail["lastTimestamp"].is_null() || length >= size {
            break;
        }
    }
    let used_tail = if head["readToEnd"] == true {
        empty_tail()
    } else {
        tail.clone()
    };
    let info = if head["skipSession"] == true || head["hasUserOrAssistant"] != true {
        json!({"title":if head["skipSession"]==true{"Sidechain Session"}else{"Empty Session"},"lastTimestamp":null,"createdAt":head["createdAt"],"messageCount":if head["readToEnd"]==true{head["messageCount"].clone()}else{Value::Null},"isSidechain":true})
    } else {
        let newest = |key: &str| filled(&used_tail[key]).or_else(|| filled(&head[key]));
        let name = alias
            .filter(|s| !s.trim().is_empty())
            .map(str::to_owned)
            .or_else(|| newest("customTitle"))
            .or_else(|| newest("aiTitle"))
            .or_else(|| {
                if include_last {
                    newest("lastPrompt")
                } else {
                    None
                }
            })
            .or_else(|| filled(&head["summary"]))
            .or_else(|| filled(&used_tail["summary"]))
            .or_else(|| filled(&head["title"]))
            .unwrap_or_else(|| "No title".into());
        json!({"title":name,"lastTimestamp":filled(&used_tail["lastTimestamp"]).or_else(||filled(&head["lastTimestamp"])),"createdAt":head["createdAt"],"messageCount":if head["readToEnd"]==true{head["messageCount"].clone()}else{Value::Null},"isSidechain":head["isSidechain"]})
    };
    Ok((info, head, tail))
}
