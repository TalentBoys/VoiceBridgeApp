use crate::services::api_client;
use crate::state::meeting_store::{MeetingStoreState, MeetingSummary};
use crate::state::settings::SettingsState;
use tauri::State;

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
            // Prefix with speaker name if available
            let speaker_prefix = match &e.speaker_label {
                Some(label) => {
                    let display_name = speaker_map
                        .and_then(|m| m.get(label))
                        .map(|name| name.as_str())
                        .unwrap_or_else(|| {
                            // Format "S1" -> "Speaker 1"
                            label.as_str()
                        });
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
        key_points_zh: parsed.get("keyPointsZh").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default(),
        action_items_zh: parsed.get("actionItemsZh").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default(),
        full_summary_zh: parsed.get("fullSummaryZh").and_then(|v| v.as_str()).unwrap_or("").to_string(),
    };

    // Save summary to meeting file
    let mut meeting = meeting;
    meeting.summary = Some(summary.clone());
    meeting_state.save(&meeting)?;

    Ok(summary)
}
