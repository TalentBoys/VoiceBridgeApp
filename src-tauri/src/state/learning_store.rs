use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LearningEntry {
    pub id: String,
    pub date: String,
    pub source_lang: String,
    pub target_lang: String,
    pub original_text: String,
    pub translated_text: String,
}

const MAX_ENTRIES: usize = 100;

pub struct LearningStoreState {
    pub entries: Mutex<Vec<LearningEntry>>,
    pub file_path: Mutex<PathBuf>,
}

impl LearningStoreState {
    pub fn new() -> Self {
        let data_dir = dirs::data_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("com.voicebridge.app")
            .join("learning");
        fs::create_dir_all(&data_dir).ok();

        let file_path = data_dir.join("history.json");
        let entries = if file_path.exists() {
            match fs::read_to_string(&file_path) {
                Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
                Err(_) => Vec::new(),
            }
        } else {
            Vec::new()
        };

        log::info!("Learning store loaded: {} entries from {:?}", entries.len(), file_path);

        Self {
            entries: Mutex::new(entries),
            file_path: Mutex::new(file_path),
        }
    }

    pub fn persist(&self) -> Result<(), String> {
        let entries = self.entries.lock().map_err(|e| e.to_string())?;
        let path = self.file_path.lock().map_err(|e| e.to_string())?;
        let json = serde_json::to_string_pretty(&*entries).map_err(|e| e.to_string())?;
        fs::write(&*path, json).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list(&self) -> Result<Vec<LearningEntry>, String> {
        let entries = self.entries.lock().map_err(|e| e.to_string())?;
        Ok(entries.clone())
    }

    pub fn add(&self, source_lang: String, target_lang: String, original_text: String, translated_text: String) -> Result<LearningEntry, String> {
        let entry = LearningEntry {
            id: format!("{}-{}", chrono::Utc::now().timestamp_millis(), &uuid::Uuid::new_v4().to_string()[..8]),
            date: chrono::Local::now().format("%Y/%m/%d %H:%M:%S").to_string(),
            source_lang,
            target_lang,
            original_text,
            translated_text,
        };

        let mut entries = self.entries.lock().map_err(|e| e.to_string())?;
        entries.insert(0, entry.clone());
        if entries.len() > MAX_ENTRIES {
            entries.truncate(MAX_ENTRIES);
        }
        drop(entries);
        self.persist()?;
        Ok(entry)
    }

    pub fn delete(&self, id: &str) -> Result<bool, String> {
        let mut entries = self.entries.lock().map_err(|e| e.to_string())?;
        let before = entries.len();
        entries.retain(|e| e.id != id);
        let removed = entries.len() < before;
        drop(entries);
        if removed {
            self.persist()?;
        }
        Ok(removed)
    }

    pub fn clear(&self) -> Result<bool, String> {
        let mut entries = self.entries.lock().map_err(|e| e.to_string())?;
        entries.clear();
        drop(entries);
        self.persist()?;
        Ok(true)
    }
}
