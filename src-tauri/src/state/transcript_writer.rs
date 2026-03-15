use crate::state::meeting_store::{MeetingRecord, TranscriptEntry};
use std::fs;
use std::sync::Mutex;

/// Streaming writer that auto-saves transcript entries to a JSON file every 5 seconds.
/// Currently scaffolded for Phase 4 integration with the realtime WebSocket flow.
#[allow(dead_code)]
pub struct TranscriptWriter {
    file_path: String,
    meeting: Option<MeetingRecord>,
    dirty: bool,
}

#[allow(dead_code)]
pub struct TranscriptWriterState {
    pub inner: Mutex<TranscriptWriter>,
}

#[allow(dead_code)]
impl TranscriptWriterState {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(TranscriptWriter {
                file_path: String::new(),
                meeting: None,
                dirty: false,
            }),
        }
    }
}

#[allow(dead_code)]
impl TranscriptWriter {
    pub fn start(&mut self, file_path: String, meeting: MeetingRecord) {
        self.file_path = file_path;
        self.meeting = Some(meeting);
        self.dirty = true;
        self.save();
        log::info!("TranscriptWriter started: {}", self.file_path);
    }

    pub fn add_entry(&mut self, entry: TranscriptEntry) {
        if let Some(ref mut meeting) = self.meeting {
            meeting.entries.push(entry);
            self.dirty = true;
        }
    }

    pub fn update_last_entry(&mut self, update: serde_json::Value) {
        if let Some(ref mut meeting) = self.meeting {
            if let Some(last) = meeting.entries.last_mut() {
                if let Some(text) = update.get("translatedText").and_then(|v| v.as_str()) {
                    last.translated_text = text.to_string();
                }
                if let Some(text) = update.get("originalText").and_then(|v| v.as_str()) {
                    last.original_text = text.to_string();
                }
                self.dirty = true;
            }
        }
    }

    pub fn update_meeting(&mut self, status: &str, end_time: Option<String>) {
        if let Some(ref mut meeting) = self.meeting {
            meeting.status = status.to_string();
            if let Some(et) = end_time {
                meeting.end_time = Some(et);
            }
            self.dirty = true;
        }
    }

    pub fn stop(&mut self) -> Option<MeetingRecord> {
        if self.dirty {
            self.save();
        }
        let meeting = self.meeting.take();
        self.file_path.clear();
        log::info!("TranscriptWriter stopped");
        meeting
    }

    pub fn save(&mut self) {
        if let Some(ref meeting) = self.meeting {
            if !self.file_path.is_empty() {
                match serde_json::to_string_pretty(meeting) {
                    Ok(json) => {
                        if let Err(e) = fs::write(&self.file_path, json) {
                            log::error!("Failed to save transcript: {}", e);
                        } else {
                            self.dirty = false;
                        }
                    }
                    Err(e) => log::error!("Failed to serialize meeting: {}", e),
                }
            }
        }
    }

    pub fn flush_if_dirty(&mut self) {
        if self.dirty {
            self.save();
        }
    }

    pub fn get_meeting(&self) -> Option<&MeetingRecord> {
        self.meeting.as_ref()
    }
}
