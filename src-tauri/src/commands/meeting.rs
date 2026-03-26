use crate::state::meeting_store::{MeetingRecord, MeetingStoreState, TranscriptEntry};
use crate::state::settings::SettingsState;
use crate::services::audio_recorder::AudioRecorderState;
use std::collections::HashMap;
use tauri::State;

#[tauri::command]
pub fn meeting_create(
    options: serde_json::Value,
    meeting_state: State<'_, MeetingStoreState>,
    settings_state: State<'_, SettingsState>,
    audio_recorder: State<'_, AudioRecorderState>,
) -> Result<MeetingRecord, String> {
    let source_language = options.get("sourceLanguage").and_then(|v| v.as_str()).unwrap_or("en").to_string();
    let target_language = options.get("targetLanguage").and_then(|v| v.as_str()).unwrap_or("zh").to_string();
    let audio_source = options.get("audioSource").and_then(|v| v.as_str()).unwrap_or("").to_string();

    // Ensure data dir is set from settings
    let settings = settings_state.inner.lock().map_err(|e| e.to_string())?;
    if !settings.meeting.data_directory.is_empty() {
        meeting_state.set_data_dir(&settings.meeting.data_directory);
    }
    let enable_recording = settings.meeting.enable_recording;
    let recording_dir = if settings.meeting.recording_directory.is_empty() {
        settings.meeting.data_directory.clone()
    } else {
        settings.meeting.recording_directory.clone()
    };
    drop(settings);

    let now = chrono::Utc::now();
    let meeting = MeetingRecord {
        id: uuid::Uuid::new_v4().to_string(),
        title: format!("Meeting {}", now.format("%Y-%m-%d %H:%M")),
        start_time: now.to_rfc3339(),
        end_time: None,
        status: "recording".to_string(),
        source_language,
        target_language,
        audio_source,
        entries: Vec::new(),
        summary: None,
        speaker_map: None,
        audio_file_path: None,
    };

    meeting_state.save(&meeting)?;
    meeting_state.set_active(Some(&meeting.id));

    // Start audio recording if enabled, using meeting title as filename
    if enable_recording && !recording_dir.is_empty() {
        audio_recorder.start_recording(&meeting.title, &recording_dir);
    }

    log::info!("Meeting created: {}", meeting.id);
    Ok(meeting)
}

#[tauri::command]
pub fn meeting_stop(
    id: String,
    state: State<'_, MeetingStoreState>,
    audio_recorder: State<'_, AudioRecorderState>,
) -> Result<Option<MeetingRecord>, String> {
    // Stop recording first (outside the write lock — no contention with JSON ops)
    let audio_path = audio_recorder.stop_recording()
        .map(|p| p.to_string_lossy().to_string());

    // Atomically finalize: load latest file, update status/endTime/audioPath, save,
    // then clear active — all under the write lock so concurrent append_entry calls
    // cannot interleave and overwrite the finalized data.
    let result = state.stop_and_finalize(&id, audio_path)?;
    log::info!("Meeting stopped: {}", id);
    Ok(result)
}

#[tauri::command]
pub fn meeting_pause(
    id: String,
    state: State<'_, MeetingStoreState>,
    audio_recorder: State<'_, AudioRecorderState>,
) -> Result<Option<MeetingRecord>, String> {
    audio_recorder.set_paused(true);
    if let Some(mut meeting) = state.load(&id)? {
        meeting.status = "paused".to_string();
        state.save(&meeting)?;
        Ok(Some(meeting))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub fn meeting_resume(
    id: String,
    state: State<'_, MeetingStoreState>,
    audio_recorder: State<'_, AudioRecorderState>,
) -> Result<Option<MeetingRecord>, String> {
    audio_recorder.set_paused(false);
    if let Some(mut meeting) = state.load(&id)? {
        meeting.status = "recording".to_string();
        state.save(&meeting)?;
        Ok(Some(meeting))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub fn meeting_list(state: State<'_, MeetingStoreState>) -> Result<Vec<MeetingRecord>, String> {
    state.list()
}

#[tauri::command]
pub fn meeting_load(id: String, state: State<'_, MeetingStoreState>) -> Result<Option<MeetingRecord>, String> {
    state.load(&id)
}

#[tauri::command]
pub fn meeting_delete(id: String, state: State<'_, MeetingStoreState>) -> Result<bool, String> {
    // Clean up WAV file if present
    if let Ok(Some(meeting)) = state.load(&id) {
        if let Some(ref audio_path) = meeting.audio_file_path {
            if let Err(e) = std::fs::remove_file(audio_path) {
                log::warn!("Failed to remove WAV file {:?}: {}", audio_path, e);
            }
        }
    }
    state.delete(&id)
}

#[tauri::command]
pub fn meeting_rename(id: String, title: String, state: State<'_, MeetingStoreState>) -> Result<Option<MeetingRecord>, String> {
    if let Some(mut meeting) = state.load(&id)? {
        meeting.title = title;
        state.save(&meeting)?;
        Ok(Some(meeting))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub fn meeting_delete_batch(ids: Vec<String>, state: State<'_, MeetingStoreState>) -> Result<usize, String> {
    let mut count = 0;
    for id in &ids {
        // Clean up WAV file if present
        if let Ok(Some(meeting)) = state.load(id) {
            if let Some(ref audio_path) = meeting.audio_file_path {
                if let Err(e) = std::fs::remove_file(audio_path) {
                    log::warn!("Failed to remove WAV file {:?}: {}", audio_path, e);
                }
            }
        }
        if state.delete(id)? {
            count += 1;
        }
    }
    Ok(count)
}

#[tauri::command]
pub fn meeting_add_entry(entry: TranscriptEntry, state: State<'_, MeetingStoreState>) -> Result<(), String> {
    state.append_entry(&entry)?;
    log::debug!("meeting_add_entry: {}", entry.id);
    Ok(())
}

#[tauri::command]
pub fn meeting_update_last_entry(update: serde_json::Value, state: State<'_, MeetingStoreState>) -> Result<(), String> {
    let text = update.get("translatedText").and_then(|v| v.as_str()).unwrap_or("");
    let entry_id = update.get("entryId").and_then(|v| v.as_str()).unwrap_or("");
    if !text.is_empty() {
        state.update_entry_translation(entry_id, text)?;
    }
    log::debug!("meeting_update_last_entry: id={}, text_len={}", entry_id, text.len());
    Ok(())
}

#[tauri::command]
pub fn meeting_update_speaker_map(
    id: String,
    speaker_map: HashMap<String, String>,
    state: State<'_, MeetingStoreState>,
) -> Result<(), String> {
    state.update_speaker_map(&id, speaker_map)?;
    log::info!("Speaker map updated for meeting: {}", id);
    Ok(())
}

#[tauri::command]
pub async fn meeting_copy_audio(
    source: String,
    destination: String,
) -> Result<(), String> {
    tokio::fs::copy(&source, &destination)
        .await
        .map_err(|e| format!("Failed to copy audio file: {}", e))?;
    Ok(())
}
