use crate::state::settings::SettingsState;
use crate::services::realtime::RealtimeState;
use crate::services::audio_recorder::AudioRecorderState;
use tauri::{AppHandle, State};

#[tauri::command]
pub async fn realtime_connect(
    config: serde_json::Value,
    app: AppHandle,
    realtime_state: State<'_, RealtimeState>,
    settings_state: State<'_, SettingsState>,
) -> Result<bool, String> {
    let (realtime_url, api_key) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        (s.api.realtime_url.clone(), s.api.api_key.clone())
    };

    let session_id = config.get("sessionId").and_then(|v| v.as_str()).unwrap_or("meeting").to_string();
    let source_language = config.get("sourceLanguage").and_then(|v| v.as_str()).unwrap_or("en").to_string();
    let target_language = config.get("targetLanguage").and_then(|v| v.as_str()).unwrap_or("zh").to_string();
    let tts_voice = config.get("ttsVoice").and_then(|v| v.as_str()).unwrap_or("alloy").to_string();
    let silence_duration_ms = config.get("silenceDurationMs").and_then(|v| v.as_u64()).unwrap_or(300) as u32;
    let vad_threshold = config.get("vadThreshold").and_then(|v| v.as_f64()).unwrap_or(0.5) as f32;
    let custom_prompt = config.get("realtimePrompt").and_then(|v| v.as_str()).unwrap_or("").to_string();

    crate::services::realtime::connect(
        realtime_state.cloned(),
        app,
        &session_id,
        &realtime_url,
        &api_key,
        &source_language,
        &target_language,
        &tts_voice,
        silence_duration_ms,
        vad_threshold,
        &custom_prompt,
    ).await
}

#[tauri::command]
pub async fn realtime_disconnect(
    session_id: Option<String>,
    realtime_state: State<'_, RealtimeState>,
) -> Result<bool, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    crate::services::realtime::disconnect(realtime_state.cloned(), &sid).await
}

#[tauri::command]
pub async fn realtime_get_state(
    session_id: Option<String>,
    realtime_state: State<'_, RealtimeState>,
) -> Result<String, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    Ok(crate::services::realtime::get_state(&realtime_state, &sid).await)
}

#[tauri::command]
pub async fn realtime_send_audio_chunk(
    session_id: Option<String>,
    base64_audio: String,
    realtime_state: State<'_, RealtimeState>,
    audio_recorder: State<'_, AudioRecorderState>,
) -> Result<(), String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    crate::services::realtime::send_audio_chunk(
        realtime_state.cloned(),
        &sid,
        &audio_recorder,
        &base64_audio,
    ).await
}

/// Start native audio capture via cpal (for virtual devices like BlackHole that
/// WKWebView cannot access through getUserMedia).
#[tauri::command]
pub async fn realtime_start_native_capture(
    session_id: Option<String>,
    device_name: String,
    app: AppHandle,
    realtime_state: State<'_, RealtimeState>,
    audio_recorder: State<'_, AudioRecorderState>,
    settings_state: State<'_, SettingsState>,
) -> Result<bool, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    let noise_gate_threshold = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        s.audio.noise_gate_threshold
    };
    let rt = tokio::runtime::Handle::current();
    crate::services::audio_input::start(&sid, &device_name, realtime_state.cloned(), &audio_recorder, rt, app, noise_gate_threshold)?;
    Ok(true)
}

/// Stop native audio capture.
#[tauri::command]
pub async fn realtime_stop_native_capture(session_id: Option<String>) -> Result<bool, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    crate::services::audio_input::stop(&sid);
    Ok(true)
}

/// Mute/unmute native audio capture (stream stays alive).
#[tauri::command]
pub async fn realtime_set_native_capture_muted(session_id: Option<String>, muted: bool) -> Result<bool, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    crate::services::audio_input::set_muted(&sid, muted);
    Ok(true)
}

/// Check if native audio capture is active.
#[tauri::command]
pub async fn realtime_native_capture_active(session_id: Option<String>) -> Result<bool, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    Ok(crate::services::audio_input::is_active(&sid))
}

/// Start secondary mic capture for mixing into meeting audio.
#[tauri::command]
pub async fn start_secondary_mic(
    session_id: Option<String>,
    device_name: String,
    settings_state: State<'_, SettingsState>,
) -> Result<bool, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    let (noise_gate, target_rate) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        let rate = match s.translation.translation_method.as_str() {
            "localVadGemini" | "localWhisper" => 16000,
            _ => 24000,
        };
        (s.audio.noise_gate_threshold, rate)
    };
    crate::services::audio_mixer::start_secondary(&sid, &device_name, target_rate, noise_gate)?;
    Ok(true)
}

/// Stop secondary mic capture.
#[tauri::command]
pub async fn stop_secondary_mic(
    session_id: Option<String>,
) -> Result<bool, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    crate::services::audio_mixer::stop_secondary(&sid);
    Ok(true)
}

/// Mute/unmute secondary mic capture.
#[tauri::command]
pub async fn set_secondary_mic_muted(
    session_id: Option<String>,
    muted: bool,
) -> Result<bool, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    crate::services::audio_mixer::set_secondary_muted(&sid, muted);
    Ok(true)
}
