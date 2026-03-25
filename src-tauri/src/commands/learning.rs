use crate::state::learning_store::{LearningEntry, LearningStoreState};
use crate::services::api_client;
use crate::state::settings::SettingsState;
use tauri::State;
use std::path::Path;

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
    let (fallback_url, model, api_key, fallback_prompt) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        let key = if s.api.fallback_api_key.is_empty() {
            s.api.api_key.clone()
        } else {
            s.api.fallback_api_key.clone()
        };
        (s.api.fallback_url.clone(), s.providers.translation.clone(), key, s.translation.fallback_prompt.clone())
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

    api_client::translate_text(&fallback_url, &api_key, &text, &source_language, &target_language, &model, &ctx, &fallback_prompt).await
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

const MAX_FILE_SIZE: usize = 25 * 1024 * 1024; // 25MB Whisper API limit

fn mime_from_extension(ext: &str) -> Result<&'static str, String> {
    match ext {
        "mp3" => Ok("audio/mpeg"),
        "wav" => Ok("audio/wav"),
        "m4a" => Ok("audio/mp4"),
        "ogg" => Ok("audio/ogg"),
        "flac" => Ok("audio/flac"),
        "webm" => Ok("audio/webm"),
        "mp4" => Ok("video/mp4"),
        _ => Err(format!("Unsupported file format: .{}", ext)),
    }
}

#[tauri::command]
pub async fn learning_transcribe_file(
    file_path: String,
    language: Option<String>,
    settings_state: State<'_, SettingsState>,
) -> Result<String, String> {
    let path = Path::new(&file_path);
    if !path.exists() {
        return Err("File not found".to_string());
    }

    let file_bytes = std::fs::read(path)
        .map_err(|e| format!("Failed to read file: {}", e))?;

    if file_bytes.len() > MAX_FILE_SIZE {
        return Err("File exceeds 25MB Whisper API limit".to_string());
    }

    let ext = path.extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let mime_type = mime_from_extension(&ext)?;

    let file_name = path.file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("audio.wav")
        .to_string();

    let (realtime_url, api_key) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        (s.api.realtime_url.clone(), s.api.api_key.clone())
    };

    let base_url = crate::utils::realtime_url_to_http_base(&realtime_url);
    let lang = language.unwrap_or_else(|| "auto".to_string());

    api_client::transcribe_audio_file(&base_url, &api_key, file_bytes, &file_name, mime_type, &lang).await
}

#[tauri::command]
pub async fn learning_save_file(
    file_path: String,
    content: String,
    is_base64: Option<bool>,
) -> Result<(), String> {
    if is_base64.unwrap_or(false) {
        use base64::Engine;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(&content)
            .map_err(|e| format!("Failed to decode base64: {}", e))?;
        std::fs::write(&file_path, bytes)
            .map_err(|e| format!("Failed to write file: {}", e))
    } else {
        std::fs::write(&file_path, content.as_bytes())
            .map_err(|e| format!("Failed to write file: {}", e))
    }
}

#[tauri::command]
pub async fn learning_save_wav(
    file_path: String,
    pcm_base64: String,
) -> Result<(), String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&pcm_base64)
        .map_err(|e| format!("Failed to decode base64: {}", e))?;

    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: 24000,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };

    let mut writer = hound::WavWriter::create(&file_path, spec)
        .map_err(|e| format!("Failed to create WAV file: {}", e))?;

    for chunk in bytes.chunks_exact(2) {
        let sample = i16::from_le_bytes([chunk[0], chunk[1]]);
        writer.write_sample(sample)
            .map_err(|e| format!("Failed to write WAV sample: {}", e))?;
    }

    writer.finalize()
        .map_err(|e| format!("Failed to finalize WAV: {}", e))?;

    Ok(())
}
