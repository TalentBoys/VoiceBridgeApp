use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use chrono;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingRecord {
    pub id: String,
    pub title: String,
    pub start_time: String,
    pub end_time: Option<String>,
    pub status: String,
    pub source_language: String,
    pub target_language: String,
    pub audio_source: String,
    pub entries: Vec<TranscriptEntry>,
    pub summary: Option<MeetingSummary>,
    /// Speaker label -> display name mapping (e.g. "S1" -> "John")
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speaker_map: Option<HashMap<String, String>>,
    /// Path to the recorded WAV audio file, if recording was enabled.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audio_file_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptEntry {
    pub id: String,
    pub timestamp: f64,
    pub original_text: String,
    pub translated_text: String,
    pub source_language: String,
    /// Speaker label extracted from model output (e.g. "S1", "S2")
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speaker_label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingSummary {
    pub provider: String,
    pub generated_at: String,
    /// Summary in English (primary)
    pub key_points: Vec<String>,
    pub action_items: Vec<String>,
    pub full_summary: String,
    /// Language code for the translated version (e.g. "zh", "ja", "de")
    #[serde(default)]
    pub summary_language: String,
    /// Translated summary in the user-chosen language
    #[serde(default)]
    pub translated_key_points: Vec<String>,
    #[serde(default)]
    pub translated_action_items: Vec<String>,
    #[serde(default)]
    pub translated_full_summary: String,
    /// Legacy Chinese fields — kept for backward compat with old meeting files
    #[serde(default, skip_serializing)]
    pub key_points_zh: Vec<String>,
    #[serde(default, skip_serializing)]
    pub action_items_zh: Vec<String>,
    #[serde(default, skip_serializing)]
    pub full_summary_zh: String,
}

pub struct MeetingStoreState {
    pub data_dir: Mutex<PathBuf>,
    /// Map of session_id -> meeting_id for currently active (recording) meetings.
    pub active_meeting_ids: Mutex<HashMap<String, String>>,
    /// Serializes read-modify-write operations on meeting JSON files to prevent
    /// concurrent writes from overwriting each other (e.g. append_entry racing
    /// with meeting_stop).
    write_lock: Mutex<()>,
}

impl MeetingStoreState {
    pub fn new() -> Self {
        let data_dir = dirs::data_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("com.voicebridge.app")
            .join("meetings");
        fs::create_dir_all(&data_dir).ok();
        Self {
            data_dir: Mutex::new(data_dir),
            active_meeting_ids: Mutex::new(HashMap::new()),
            write_lock: Mutex::new(()),
        }
    }

    pub fn set_data_dir(&self, dir: &str) {
        let path = PathBuf::from(dir);
        fs::create_dir_all(&path).ok();
        *self.data_dir.lock().unwrap() = path;
    }

    fn file_path(&self, id: &str) -> PathBuf {
        self.data_dir.lock().unwrap().join(format!("{}.json", id))
    }

    pub fn save(&self, meeting: &MeetingRecord) -> Result<(), String> {
        let path = self.file_path(&meeting.id);
        let json = serde_json::to_string_pretty(meeting).map_err(|e| e.to_string())?;
        fs::write(path, json).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn load(&self, id: &str) -> Result<Option<MeetingRecord>, String> {
        let path = self.file_path(id);
        if !path.exists() {
            return Ok(None);
        }
        let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
        let mut meeting: MeetingRecord = serde_json::from_str(&content).map_err(|e| e.to_string())?;
        // Migrate legacy Chinese-only summaries to the new generic translated fields
        if let Some(ref mut s) = meeting.summary {
            if s.translated_key_points.is_empty() && !s.key_points_zh.is_empty() {
                s.summary_language = "zh".to_string();
                s.translated_key_points = std::mem::take(&mut s.key_points_zh);
                s.translated_action_items = std::mem::take(&mut s.action_items_zh);
                s.translated_full_summary = std::mem::take(&mut s.full_summary_zh);
            }
        }
        Ok(Some(meeting))
    }

    pub fn list(&self) -> Result<Vec<MeetingRecord>, String> {
        let dir = self.data_dir.lock().map_err(|e| e.to_string())?;
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let mut meetings = Vec::new();
        let entries = fs::read_dir(&*dir).map_err(|e| e.to_string())?;
        for entry in entries {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            if path.extension().map_or(false, |ext| ext == "json") {
                match fs::read_to_string(&path) {
                    Ok(content) => {
                        if let Ok(mut meeting) = serde_json::from_str::<MeetingRecord>(&content) {
                            // Migrate legacy Chinese-only summaries
                            if let Some(ref mut s) = meeting.summary {
                                if s.translated_key_points.is_empty() && !s.key_points_zh.is_empty() {
                                    s.summary_language = "zh".to_string();
                                    s.translated_key_points = std::mem::take(&mut s.key_points_zh);
                                    s.translated_action_items = std::mem::take(&mut s.action_items_zh);
                                    s.translated_full_summary = std::mem::take(&mut s.full_summary_zh);
                                }
                            }
                            meetings.push(meeting);
                        }
                    }
                    Err(e) => log::warn!("Failed to read meeting file {:?}: {}", path, e),
                }
            }
        }
        // Sort by start time descending
        meetings.sort_by(|a, b| b.start_time.cmp(&a.start_time));
        Ok(meetings)
    }

    pub fn delete(&self, id: &str) -> Result<bool, String> {
        let path = self.file_path(id);
        if !path.exists() {
            return Ok(false);
        }
        fs::remove_file(path).map_err(|e| e.to_string())?;
        Ok(true)
    }

    /// Set or clear the active meeting for a specific session.
    pub fn set_active(&self, session_id: &str, meeting_id: Option<&str>) {
        let mut map = self.active_meeting_ids.lock().unwrap();
        match meeting_id {
            Some(id) => { map.insert(session_id.to_string(), id.to_string()); }
            None => { map.remove(session_id); }
        }
    }

    /// Get the active meeting ID for a specific session.
    pub fn get_active_id(&self, session_id: &str) -> Option<String> {
        self.active_meeting_ids.lock().unwrap().get(session_id).cloned()
    }

    /// Append a transcript entry to the active meeting for a specific session.
    pub fn append_entry(&self, session_id: &str, entry: &TranscriptEntry) -> Result<(), String> {
        let _lock = self.write_lock.lock().map_err(|e| e.to_string())?;
        let id = match self.get_active_id(session_id) {
            Some(id) => id,
            None => {
                log::debug!("append_entry[{}]: no active meeting, skipping", session_id);
                return Ok(());
            }
        };
        let mut meeting = self.load(&id)?.ok_or("Active meeting file not found")?;
        meeting.entries.push(entry.clone());
        self.save(&meeting)
    }

    /// Update a transcript entry's translated text by entry ID in the active meeting for a session.
    pub fn update_entry_translation(&self, session_id: &str, entry_id: &str, translated_text: &str) -> Result<(), String> {
        let _lock = self.write_lock.lock().map_err(|e| e.to_string())?;
        let id = match self.get_active_id(session_id) {
            Some(id) => id,
            None => {
                log::debug!("update_entry_translation[{}]: no active meeting, skipping", session_id);
                return Ok(());
            }
        };
        let mut meeting = self.load(&id)?.ok_or("Active meeting file not found")?;
        if let Some(entry) = meeting.entries.iter_mut().find(|e| e.id == entry_id) {
            entry.translated_text = translated_text.to_string();
        }
        self.save(&meeting)
    }

    /// Update the speaker_map for a meeting (rename speakers).
    pub fn update_speaker_map(&self, id: &str, speaker_map: HashMap<String, String>) -> Result<(), String> {
        let mut meeting = self.load(id)?.ok_or(format!("Meeting not found: {}", id))?;
        meeting.speaker_map = Some(speaker_map);
        self.save(&meeting)
    }

    /// Atomically finalize a meeting: load the latest file, set completed status,
    /// end time, and audio path, then save — all under the write lock so no
    /// concurrent append_entry can interleave.
    /// Only clears the active mapping for the given session_id.
    pub fn stop_and_finalize(&self, session_id: &str, id: &str, audio_path: Option<String>) -> Result<Option<MeetingRecord>, String> {
        let _lock = self.write_lock.lock().map_err(|e| e.to_string())?;
        if let Some(mut meeting) = self.load(id)? {
            meeting.status = "completed".to_string();
            meeting.end_time = Some(chrono::Utc::now().to_rfc3339());
            if let Some(path) = audio_path {
                meeting.audio_file_path = Some(path);
            }
            self.save(&meeting)?;
            self.set_active(session_id, None);
            Ok(Some(meeting))
        } else {
            self.set_active(session_id, None);
            Ok(None)
        }
    }
}
