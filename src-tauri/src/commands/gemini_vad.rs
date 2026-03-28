use crate::services::gemini_vad::GeminiVadState;
use crate::state::settings::SettingsState;
use tauri::{AppHandle, State};

/// Start a Gemini VAD session.
#[tauri::command]
pub async fn gemini_vad_start(
    session_id: Option<String>,
    gemini_vad_state: State<'_, GeminiVadState>,
    settings_state: State<'_, SettingsState>,
) -> Result<bool, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    let context_count = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        s.translation.context_count as usize
    };
    crate::services::gemini_vad::start_session(&gemini_vad_state, &sid, context_count).await;
    Ok(true)
}

/// Stop a Gemini VAD session.
#[tauri::command]
pub async fn gemini_vad_stop(
    session_id: Option<String>,
    gemini_vad_state: State<'_, GeminiVadState>,
) -> Result<bool, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    crate::services::gemini_vad::stop_session(&gemini_vad_state, &sid).await;
    Ok(true)
}

/// Stream transcribe+translate audio via Gemini.
/// Reads settings for API URL, key, model, and prompt.
#[tauri::command]
pub async fn gemini_vad_stream_transcribe(
    session_id: Option<String>,
    audio_base64_wav: String,
    source_language: Option<String>,
    target_language: Option<String>,
    app: AppHandle,
    gemini_vad_state: State<'_, GeminiVadState>,
    settings_state: State<'_, SettingsState>,
) -> Result<(), String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());

    let (base_url, api_key, model, custom_prompt, context_count, src_lang, tgt_lang) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        (
            s.api.fallback_url.clone(),
            s.api.fallback_api_key.clone(),
            s.providers.translation.clone(),
            s.translation.fallback_prompt.clone(),
            s.translation.context_count as usize,
            source_language.unwrap_or_else(|| s.translation.source_language.clone()),
            target_language.unwrap_or_else(|| s.translation.target_language.clone()),
        )
    };

    crate::services::gemini_vad::stream_transcribe(
        &gemini_vad_state,
        &app,
        &sid,
        &audio_base64_wav,
        &base_url,
        &api_key,
        &model,
        &src_lang,
        &tgt_lang,
        &custom_prompt,
        context_count,
    )
    .await
}

/// Start native audio capture for VAD (emits PCM chunks to frontend via events
/// instead of routing to WebSocket).
#[tauri::command]
pub async fn vad_start_native_stream(
    session_id: Option<String>,
    device_name: String,
    app: AppHandle,
    settings_state: State<'_, SettingsState>,
) -> Result<bool, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    let noise_gate_threshold = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        s.audio.noise_gate_threshold
    };
    crate::services::audio_input::start_for_vad(&sid, &device_name, app, noise_gate_threshold)?;
    Ok(true)
}

/// Stop native audio capture for VAD.
#[tauri::command]
pub async fn vad_stop_native_stream(
    session_id: Option<String>,
) -> Result<bool, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    crate::services::audio_input::stop_vad(&sid);
    Ok(true)
}
