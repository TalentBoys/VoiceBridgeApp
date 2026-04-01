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
    let session_id = options.get("sessionId").and_then(|v| v.as_str()).unwrap_or("meeting").to_string();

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
    let recording_sample_rate = if settings.translation.translation_method == "localVadGemini" { 16000 } else { 24000 };
    drop(settings);

    let now = chrono::Utc::now();
    let title_suffix = if session_id == "interpretation" { " (Interpretation)" } else { "" };
    let title = format!("Meeting {}{}", now.format("%Y-%m-%d %H:%M"), title_suffix);

    let meeting = MeetingRecord {
        id: uuid::Uuid::new_v4().to_string(),
        title: title.clone(),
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
    meeting_state.set_active(&session_id, Some(&meeting.id));

    // Start audio recording if enabled, using meeting title as filename
    if enable_recording && !recording_dir.is_empty() {
        audio_recorder.start_recording(&session_id, &title, &recording_dir, recording_sample_rate);
    }

    log::info!("Meeting created: {} (session={})", meeting.id, session_id);
    Ok(meeting)
}

#[tauri::command]
pub fn meeting_stop(
    id: String,
    session_id: Option<String>,
    state: State<'_, MeetingStoreState>,
    audio_recorder: State<'_, AudioRecorderState>,
) -> Result<Option<MeetingRecord>, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());

    // Stop recording first (outside the write lock — no contention with JSON ops)
    let audio_path = audio_recorder.stop_recording(&sid)
        .map(|p| p.to_string_lossy().to_string());

    // Atomically finalize: load latest file, update status/endTime/audioPath, save,
    // then clear active — all under the write lock so concurrent append_entry calls
    // cannot interleave and overwrite the finalized data.
    let result = state.stop_and_finalize(&sid, &id, audio_path)?;
    log::info!("Meeting stopped: {} (session={})", id, sid);
    Ok(result)
}

#[tauri::command]
pub fn meeting_pause(
    id: String,
    session_id: Option<String>,
    state: State<'_, MeetingStoreState>,
    audio_recorder: State<'_, AudioRecorderState>,
) -> Result<Option<MeetingRecord>, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    audio_recorder.set_paused(&sid, true);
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
    session_id: Option<String>,
    state: State<'_, MeetingStoreState>,
    audio_recorder: State<'_, AudioRecorderState>,
) -> Result<Option<MeetingRecord>, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    audio_recorder.set_paused(&sid, false);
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
pub fn meeting_add_entry(
    entry: TranscriptEntry,
    session_id: Option<String>,
    state: State<'_, MeetingStoreState>,
) -> Result<(), String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    state.append_entry(&sid, &entry)?;
    log::debug!("meeting_add_entry[{}]: {}", sid, entry.id);
    Ok(())
}

#[tauri::command]
pub fn meeting_update_last_entry(update: serde_json::Value, state: State<'_, MeetingStoreState>) -> Result<(), String> {
    let text = update.get("translatedText").and_then(|v| v.as_str()).unwrap_or("");
    let entry_id = update.get("entryId").and_then(|v| v.as_str()).unwrap_or("");
    let sid = update.get("sessionId").and_then(|v| v.as_str()).unwrap_or("meeting");
    if !text.is_empty() {
        state.update_entry_translation(sid, entry_id, text)?;
    }
    log::debug!("meeting_update_last_entry[{}]: id={}, text_len={}", sid, entry_id, text.len());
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

#[tauri::command]
pub fn recorder_write_chunk(
    session_id: String,
    base64_audio: String,
    audio_recorder: State<'_, AudioRecorderState>,
) -> Result<(), String> {
    // Mix with secondary mic if active for this session
    let mixed = crate::services::audio_mixer::mix_with_secondary(&session_id, &base64_audio);
    audio_recorder.write_chunk(&session_id, &mixed);
    Ok(())
}
