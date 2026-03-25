use crate::services::api_client;
use crate::state::settings::SettingsState;
use tauri::State;

#[tauri::command]
pub async fn tts_synthesize(
    options: serde_json::Value,
    settings_state: State<'_, SettingsState>,
) -> Result<String, String> {
    let (realtime_url, api_key, tts_url, tts_api_key) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        (
            s.api.realtime_url.clone(),
            s.api.api_key.clone(),
            s.api.tts_url.clone(),
            s.api.tts_api_key.clone(),
        )
    };

    let text = options.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let voice = options.get("voice").and_then(|v| v.as_str()).unwrap_or("alloy").to_string();
    let model = options.get("model").and_then(|v| v.as_str()).unwrap_or("tts-1").to_string();
    let speed = options.get("speed").and_then(|v| v.as_f64()).unwrap_or(1.0) as f32;
    let language = options.get("language").and_then(|v| v.as_str()).unwrap_or("").to_string();

    if !tts_url.is_empty() {
        // Qwen TTS path
        let key = if tts_api_key.is_empty() { &api_key } else { &tts_api_key };
        api_client::tts_synthesize_qwen_split(&tts_url, key, &text, &voice, speed, &language).await
    } else {
        // OpenAI TTS path (existing behavior)
        let base_url = crate::utils::realtime_url_to_http_base(&realtime_url);
        api_client::tts_synthesize(&base_url, &api_key, &text, &voice, &model, speed).await
    }
}

#[tauri::command]
pub async fn tts_list_speakers(
    settings_state: State<'_, SettingsState>,
) -> Result<serde_json::Value, String> {
    let (tts_url, tts_api_key) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        (s.api.tts_url.clone(), s.api.tts_api_key.clone())
    };
    if tts_url.is_empty() {
        return Err("TTS URL not configured".to_string());
    }
    api_client::tts_list_speakers(&tts_url, &tts_api_key).await
}

#[tauri::command]
pub async fn tts_register_speaker(
    name: String,
    ref_audio_base64: String,
    ref_text: String,
    settings_state: State<'_, SettingsState>,
) -> Result<serde_json::Value, String> {
    let (tts_url, tts_api_key) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        (s.api.tts_url.clone(), s.api.tts_api_key.clone())
    };
    if tts_url.is_empty() {
        return Err("TTS URL not configured".to_string());
    }
    let audio_bytes = base64::Engine::decode(
        &base64::engine::general_purpose::STANDARD,
        &ref_audio_base64,
    ).map_err(|e| format!("Failed to decode ref audio: {}", e))?;

    api_client::tts_register_speaker(&tts_url, &tts_api_key, &name, audio_bytes, &ref_text).await
}
