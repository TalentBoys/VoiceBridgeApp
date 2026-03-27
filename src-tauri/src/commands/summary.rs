use crate::services::api_client;
use crate::state::meeting_store::{MeetingStoreState, MeetingSummary};
use crate::state::settings::SettingsState;
use tauri::State;

fn language_code_to_name(code: &str) -> &str {
    match code {
        "zh" => "Chinese",
        "ja" => "Japanese",
        "ko" => "Korean",
        "de" => "German",
        "fr" => "French",
        "es" => "Spanish",
        "vi" => "Vietnamese",
        "th" => "Thai",
        "id" => "Indonesian",
        "ms" => "Malay",
        "hi" => "Hindi",
        "ar" => "Arabic",
        "pt" => "Portuguese",
        "ru" => "Russian",
        "it" => "Italian",
        "tr" => "Turkish",
        "en" => "English",
        other => other,
    }
}

#[tauri::command]
pub async fn summary_generate(
    meeting_id: String,
    model: Option<String>,
    meeting_state: State<'_, MeetingStoreState>,
    settings_state: State<'_, SettingsState>,
) -> Result<MeetingSummary, String> {
    let (summary_url, api_key) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        let url = if s.api.summary_url.is_empty() {
            s.api.fallback_url.clone()
        } else {
            s.api.summary_url.clone()
        };
        let key = if s.api.summary_api_key.is_empty() {
            if s.api.fallback_api_key.is_empty() {
                s.api.api_key.clone()
            } else {
                s.api.fallback_api_key.clone()
            }
        } else {
            s.api.summary_api_key.clone()
        };
        (url, key)
    };
    let summary_model = model.unwrap_or_else(|| {
        settings_state.inner.lock()
            .map(|s| s.providers.summary.clone())
            .unwrap_or_else(|_| "anthropic--claude-4.6-opus".to_string())
    });

    let meeting = meeting_state.load(&meeting_id)?
        .ok_or_else(|| format!("Meeting not found: {}", meeting_id))?;

    // Build transcript text with speaker labels
    let speaker_map = meeting.speaker_map.as_ref();
    let transcript_text: String = meeting.entries.iter()
        .map(|e| {
            let total_seconds = (e.timestamp / 1000.0) as u64;
            let minutes = total_seconds / 60;
            let seconds = total_seconds % 60;
            let speaker_prefix = match &e.speaker_label {
                Some(label) => {
                    let display_name = speaker_map
                        .and_then(|m| m.get(label))
                        .map(|name| name.as_str())
                        .unwrap_or_else(|| label.as_str());
                    format!("[{}] ", display_name)
                }
                None => String::new(),
            };
            format!("[{:02}:{:02}] {}Original: {}\nTranslation: {}", minutes, seconds, speaker_prefix, e.original_text, e.translated_text)
        })
        .collect::<Vec<_>>()
        .join("\n\n");

    let parsed = api_client::generate_summary(&summary_url, &api_key, &transcript_text, &summary_model).await?;

    let summary = MeetingSummary {
        provider: summary_model,
        generated_at: chrono::Utc::now().to_rfc3339(),
        key_points: parsed.get("keyPoints").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default(),
        action_items: parsed.get("actionItems").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default(),
        full_summary: parsed.get("fullSummary").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        summary_language: String::new(),
        translated_key_points: Vec::new(),
        translated_action_items: Vec::new(),
        translated_full_summary: String::new(),
        key_points_zh: Vec::new(),
        action_items_zh: Vec::new(),
        full_summary_zh: String::new(),
    };

    // Save summary to meeting file
    let mut meeting = meeting;
    meeting.summary = Some(summary.clone());
    meeting_state.save(&meeting)?;

    Ok(summary)
}

#[tauri::command]
pub async fn summary_translate(
    meeting_id: String,
    target_language: String,
    model: Option<String>,
    meeting_state: State<'_, MeetingStoreState>,
    settings_state: State<'_, SettingsState>,
) -> Result<MeetingSummary, String> {
    let meeting = meeting_state.load(&meeting_id)?
        .ok_or_else(|| format!("Meeting not found: {}", meeting_id))?;
    let summary = meeting.summary.as_ref()
        .ok_or("No summary to translate — generate one first")?;

    let (summary_url, api_key) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        let url = if s.api.summary_url.is_empty() {
            s.api.fallback_url.clone()
        } else {
            s.api.summary_url.clone()
        };
        let key = if s.api.summary_api_key.is_empty() {
            if s.api.fallback_api_key.is_empty() {
                s.api.api_key.clone()
            } else {
                s.api.fallback_api_key.clone()
            }
        } else {
            s.api.summary_api_key.clone()
        };
        (url, key)
    };
    let translate_model = model.unwrap_or_else(|| {
        settings_state.inner.lock()
            .map(|s| s.providers.summary.clone())
            .unwrap_or_else(|_| "anthropic--claude-4.6-opus".to_string())
    });

    // Build the English summary as JSON input for translation
    let summary_input = serde_json::json!({
        "keyPoints": summary.key_points,
        "actionItems": summary.action_items,
        "fullSummary": summary.full_summary,
    });

    let target_lang_name = language_code_to_name(&target_language);
    let parsed = api_client::translate_summary(
        &summary_url, &api_key,
        &summary_input.to_string(),
        &translate_model,
        target_lang_name,
    ).await?;

    let mut updated = summary.clone();
    updated.summary_language = target_language;
    updated.translated_key_points = parsed.get("translatedKeyPoints")
        .and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
    updated.translated_action_items = parsed.get("translatedActionItems")
        .and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
    updated.translated_full_summary = parsed.get("translatedFullSummary")
        .and_then(|v| v.as_str()).unwrap_or("").to_string();

    let mut meeting = meeting;
    meeting.summary = Some(updated.clone());
    meeting_state.save(&meeting)?;

    Ok(updated)
}
