use crate::services::whisper::WhisperState;
use crate::state::settings::SettingsState;
use tauri::{AppHandle, State};

/// Check if a whisper model is downloaded.
#[tauri::command]
pub async fn whisper_check_model(model: String) -> Result<serde_json::Value, String> {
    let (exists, size) = crate::services::whisper::check_model(&model);
    Ok(serde_json::json!({ "exists": exists, "size": size }))
}

/// Download a whisper model from Hugging Face.
#[tauri::command]
pub async fn whisper_download_model(model: String, app: AppHandle) -> Result<(), String> {
    crate::services::whisper::download_model(&model, &app).await
}

/// Delete a downloaded whisper model.
#[tauri::command]
pub async fn whisper_delete_model(model: String) -> Result<(), String> {
    crate::services::whisper::delete_model(&model)
}

/// Start a whisper session: loads the model into memory.
#[tauri::command]
pub async fn whisper_start(
    session_id: Option<String>,
    whisper_state: State<'_, WhisperState>,
    settings_state: State<'_, SettingsState>,
) -> Result<bool, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    let (model, context_count) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        (
            s.whisper.model.clone(),
            s.translation.context_count as usize,
        )
    };
    crate::services::whisper::start_session(&whisper_state, &sid, &model, context_count).await?;
    Ok(true)
}

/// Stop a whisper session: frees the model from memory.
#[tauri::command]
pub async fn whisper_stop(
    session_id: Option<String>,
    whisper_state: State<'_, WhisperState>,
) -> Result<bool, String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());
    crate::services::whisper::stop_session(&whisper_state, &sid).await;
    Ok(true)
}

/// Transcribe audio locally with whisper, then translate via the fast translation API.
#[tauri::command]
pub async fn whisper_transcribe(
    session_id: Option<String>,
    audio_base64_wav: String,
    source_language: Option<String>,
    target_language: Option<String>,
    app: AppHandle,
    whisper_state: State<'_, WhisperState>,
    settings_state: State<'_, SettingsState>,
) -> Result<(), String> {
    let sid = session_id.unwrap_or_else(|| "meeting".to_string());

    let (translate_url, translate_api_key, translate_model, translate_prompt, context_count, src_lang, tgt_lang) = {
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

    crate::services::whisper::transcribe_and_translate(
        &whisper_state,
        &app,
        &sid,
        &audio_base64_wav,
        &src_lang,
        &tgt_lang,
        &translate_url,
        &translate_api_key,
        &translate_model,
        &translate_prompt,
        context_count,
    )
    .await
}
