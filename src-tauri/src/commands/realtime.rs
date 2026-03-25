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

    let source_language = config.get("sourceLanguage").and_then(|v| v.as_str()).unwrap_or("en").to_string();
    let target_language = config.get("targetLanguage").and_then(|v| v.as_str()).unwrap_or("zh").to_string();
    let enable_tts = config.get("enableTTS").and_then(|v| v.as_bool()).unwrap_or(false);
    let tts_voice = config.get("ttsVoice").and_then(|v| v.as_str()).unwrap_or("alloy").to_string();
    let silence_duration_ms = config.get("silenceDurationMs").and_then(|v| v.as_u64()).unwrap_or(300) as u32;
    let vad_threshold = config.get("vadThreshold").and_then(|v| v.as_f64()).unwrap_or(0.5) as f32;
    let custom_prompt = config.get("realtimePrompt").and_then(|v| v.as_str()).unwrap_or("").to_string();

    crate::services::realtime::connect(
        realtime_state.cloned(),
        app,
        &realtime_url,
        &api_key,
        &source_language,
        &target_language,
        enable_tts,
        &tts_voice,
        silence_duration_ms,
        vad_threshold,
        &custom_prompt,
    ).await
}

#[tauri::command]
pub async fn realtime_disconnect(
    realtime_state: State<'_, RealtimeState>,
) -> Result<bool, String> {
    crate::services::realtime::disconnect(realtime_state.cloned()).await
}

#[tauri::command]
pub async fn realtime_get_state(
    realtime_state: State<'_, RealtimeState>,
) -> Result<String, String> {
    let guard = realtime_state.0.lock().await;
    match &*guard {
        Some(session) => Ok(session.state.clone()),
        None => Ok("disconnected".to_string()),
    }
}

#[tauri::command]
pub async fn realtime_send_audio_chunk(
    base64_audio: String,
    realtime_state: State<'_, RealtimeState>,
    audio_recorder: State<'_, AudioRecorderState>,
) -> Result<(), String> {
    crate::services::realtime::send_audio_chunk(
        realtime_state.cloned(),
        &audio_recorder,
        &base64_audio,
    ).await
}

/// Start native audio capture via cpal (for virtual devices like BlackHole that
/// WKWebView cannot access through getUserMedia).
#[tauri::command]
pub async fn realtime_start_native_capture(
    device_name: String,
    app: AppHandle,
    realtime_state: State<'_, RealtimeState>,
    audio_recorder: State<'_, AudioRecorderState>,
    settings_state: State<'_, SettingsState>,
) -> Result<bool, String> {
    let noise_gate_threshold = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        s.audio.noise_gate_threshold
    };
    let rt = tokio::runtime::Handle::current();
    crate::services::audio_input::start(&device_name, realtime_state.cloned(), &audio_recorder, rt, app, noise_gate_threshold)?;
    Ok(true)
}

/// Stop native audio capture.
#[tauri::command]
pub async fn realtime_stop_native_capture() -> Result<bool, String> {
    crate::services::audio_input::stop();
    Ok(true)
}

/// Mute/unmute native audio capture (stream stays alive).
#[tauri::command]
pub async fn realtime_set_native_capture_muted(muted: bool) -> Result<bool, String> {
    crate::services::audio_input::set_muted(muted);
    Ok(true)
}

/// Check if native audio capture is active.
#[tauri::command]
pub async fn realtime_native_capture_active() -> Result<bool, String> {
    Ok(crate::services::audio_input::is_active())
}
