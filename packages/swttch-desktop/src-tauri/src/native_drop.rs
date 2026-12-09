use base64::Engine;
use serde_json::{json, Value};
use std::path::PathBuf;
use tokio::io::AsyncReadExt;

pub async fn read_entries(paths: Vec<PathBuf>) -> Vec<Value> {
    let mut entries = Vec::new();
    // Larger images remain normal path attachments; bound the total inline allocation.
    let mut remaining = 20 * 1024 * 1024;
    for path in paths.into_iter().take(128) {
        let Ok(metadata) = tokio::fs::metadata(&path).await else {
            continue;
        };
        let mut entry = json!({"path":path.to_string_lossy(),"type":if metadata.is_dir(){"folder"}else{"file"}});
        let mime = mime_guess::from_path(&path)
            .first_or_octet_stream()
            .to_string();
        if metadata.is_file()
            && matches!(
                mime.as_str(),
                "image/png" | "image/jpeg" | "image/gif" | "image/webp"
            )
            && metadata.len() <= remaining
        {
            if let Ok(file) = tokio::fs::File::open(&path).await {
                let mut bytes = Vec::new();
                if file
                    .take(remaining + 1)
                    .read_to_end(&mut bytes)
                    .await
                    .is_ok()
                    && bytes.len() as u64 <= remaining
                {
                    remaining -= bytes.len() as u64;
                    entry["name"] = json!(path.file_name().unwrap_or_default().to_string_lossy());
                    entry["mime"] = json!(mime);
                    entry["data"] = json!(base64::engine::general_purpose::STANDARD.encode(bytes));
                }
            }
        }
        entries.push(entry);
    }
    entries
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn native_paths_preserve_folders_files_and_inline_image_bytes() {
        let root = std::env::temp_dir().join(format!("swttch-drop-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let text = root.join("한글 🚀.txt");
        std::fs::write(&text, b"text").unwrap();
        let image = root.join("picture.png");
        std::fs::write(&image, b"image bytes").unwrap();
        let rows = super::read_entries(vec![
            root.clone(),
            text.clone(),
            image.clone(),
            root.join("missing"),
        ])
        .await;
        std::fs::remove_dir_all(&root).unwrap();
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0]["type"], "folder");
        assert_eq!(rows[1]["path"], text.to_string_lossy().as_ref());
        assert_eq!(rows[1]["type"], "file");
        assert!(rows[1].get("data").is_none());
        assert_eq!(rows[2]["mime"], "image/png");
        assert_eq!(rows[2]["data"], "aW1hZ2UgYnl0ZXM=");
    }
}
