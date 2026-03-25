use crate::services::api_client;
use crate::state::settings::SettingsState;
use tauri::State;

#[tauri::command]
pub async fn tts_synthesize(
    options: serde_json::Value,
    settings_state: State<'_, SettingsState>,
) -> Result<String, String> {
    let (realtime_url, api_key) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        (s.api.realtime_url.clone(), s.api.api_key.clone())
    };

    // Derive OpenAI-compatible HTTP base from realtime WS URL for TTS
    let base_url = crate::utils::realtime_url_to_http_base(&realtime_url);

    let text = options.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let voice = options.get("voice").and_then(|v| v.as_str()).unwrap_or("alloy").to_string();
    let model = options.get("model").and_then(|v| v.as_str()).unwrap_or("tts-1").to_string();
    let speed = options.get("speed").and_then(|v| v.as_f64()).unwrap_or(1.0) as f32;

    api_client::tts_synthesize(&base_url, &api_key, &text, &voice, &model, speed).await
}
