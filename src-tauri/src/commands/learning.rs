use crate::state::learning_store::{LearningEntry, LearningStoreState};
use crate::services::api_client;
use crate::state::settings::SettingsState;
use tauri::State;

#[tauri::command]
pub async fn learning_transcribe(
    audio_base64: String,
    language: Option<String>,
    settings_state: State<'_, SettingsState>,
) -> Result<String, String> {
    let (realtime_url, api_key) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        (s.api.realtime_url.clone(), s.api.api_key.clone())
    };

    // Derive OpenAI-compatible HTTP base from realtime WS URL
    // e.g. ws://host/openai/v1/realtime -> http://host/openai
    let base_url = crate::utils::realtime_url_to_http_base(&realtime_url);

    let lang = language.unwrap_or_else(|| "en".to_string());
    api_client::transcribe_audio(&base_url, &api_key, &audio_base64, &lang).await
}

#[tauri::command]
pub async fn learning_translate(
    text: String,
    source_language: String,
    target_language: String,
    context: Option<Vec<Vec<String>>>,
    settings_state: State<'_, SettingsState>,
) -> Result<String, String> {
    let (fallback_url, model, api_key) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        let key = if s.api.fallback_api_key.is_empty() {
            s.api.api_key.clone()
        } else {
            s.api.fallback_api_key.clone()
        };
        (s.api.fallback_url.clone(), s.providers.translation.clone(), key)
    };

    // Convert [[original, translated], ...] to Vec<(String, String)>
    let ctx: Vec<(String, String)> = context
        .unwrap_or_default()
        .into_iter()
        .filter_map(|pair| {
            if pair.len() == 2 {
                Some((pair[0].clone(), pair[1].clone()))
            } else {
                None
            }
        })
        .collect();

    api_client::translate_text(&fallback_url, &api_key, &text, &source_language, &target_language, &model, &ctx).await
}

#[tauri::command]
pub fn learning_history_list(state: State<'_, LearningStoreState>) -> Result<Vec<LearningEntry>, String> {
    state.list()
}

#[tauri::command]
pub fn learning_history_add(
    entry: serde_json::Value,
    state: State<'_, LearningStoreState>,
) -> Result<LearningEntry, String> {
    let source_lang = entry.get("sourceLang").and_then(|v| v.as_str()).unwrap_or("en").to_string();
    let target_lang = entry.get("targetLang").and_then(|v| v.as_str()).unwrap_or("zh").to_string();
    let original_text = entry.get("originalText").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let translated_text = entry.get("translatedText").and_then(|v| v.as_str()).unwrap_or("").to_string();
    state.add(source_lang, target_lang, original_text, translated_text)
}

#[tauri::command]
pub fn learning_history_delete(id: String, state: State<'_, LearningStoreState>) -> Result<bool, String> {
    state.delete(&id)
}

#[tauri::command]
pub fn learning_history_clear(state: State<'_, LearningStoreState>) -> Result<bool, String> {
    state.clear()
}
