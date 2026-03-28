use futures_util::StreamExt;
use std::collections::HashMap;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;

/// Per-session state for Local VAD + Gemini streaming.
pub struct GeminiVadSession {
    /// Conversation history as (role, text) pairs for multi-turn context.
    history: Vec<(String, String)>,
    /// Maximum number of context turns to include.
    max_context: usize,
}

/// Shared state for all Gemini VAD sessions.
pub struct GeminiVadState(pub Arc<Mutex<HashMap<String, GeminiVadSession>>>);

impl Clone for GeminiVadState {
    fn clone(&self) -> Self {
        Self(Arc::clone(&self.0))
    }
}

impl GeminiVadState {
    pub fn new() -> Self {
        Self(Arc::new(Mutex::new(HashMap::new())))
    }
}

/// Map ISO 639-1 language code to a human-readable English name for prompts.
fn language_display_name(code: &str) -> &str {
    match code {
        "en" => "English",
        "zh" => "Chinese (Mandarin)",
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
        "auto" => "the spoken language",
        _ => code,
    }
}

/// Create a new Gemini VAD session.
pub async fn start_session(
    state: &GeminiVadState,
    session_id: &str,
    context_count: usize,
) {
    let mut guard = state.0.lock().await;
    guard.insert(
        session_id.to_string(),
        GeminiVadSession {
            history: Vec::new(),
            max_context: context_count,
        },
    );
    log::info!("[{}] gemini_vad: session started (context={})", session_id, context_count);
}

/// Stop and remove a Gemini VAD session.
pub async fn stop_session(state: &GeminiVadState, session_id: &str) {
    let mut guard = state.0.lock().await;
    guard.remove(session_id);
    log::info!("[{}] gemini_vad: session stopped", session_id);
}

/// Stream transcribe+translate audio via Gemini streamGenerateContent SSE.
///
/// Sends audio as inline_data in a multi-turn conversation, streams SSE deltas
/// back to the frontend via Tauri events.
pub async fn stream_transcribe(
    state: &GeminiVadState,
    app: &AppHandle,
    session_id: &str,
    audio_base64_wav: &str,
    base_url: &str,
    api_key: &str,
    model: &str,
    source_language: &str,
    target_language: &str,
    custom_prompt: &str,
    context_count: usize,
) -> Result<(), String> {
    let source_name = language_display_name(source_language);
    let target_name = language_display_name(target_language);

    // Build system instruction
    let system_prompt = if custom_prompt.is_empty() {
        format!(
            "You are a speech transcription and translation assistant.\n\
             Given audio input in {source}, you must:\n\
             1. Transcribe the speech accurately in its original language\n\
             2. Translate the transcription into {target}\n\n\
             Output format (strict, one pair per detected sentence):\n\
             [Original]: <transcribed text>\n\
             [Translation]: <translated text>\n\n\
             If multiple sentences are detected, output each pair separately:\n\
             [Original]: <sentence 1>\n\
             [Translation]: <translation 1>\n\
             [Original]: <sentence 2>\n\
             [Translation]: <translation 2>\n\n\
             Rules:\n\
             - If no clear speech is detected, output exactly: [Empty]\n\
             - Preserve technical terms, proper nouns, and acronyms in their original form\n\
             - Be natural, accurate, and concise\n\
             - Output ONLY the required format, nothing else",
            source = source_name,
            target = target_name,
        )
    } else {
        custom_prompt
            .replace("{source}", source_name)
            .replace("{target}", target_name)
    };

    // Get history from session
    let history = {
        let guard = state.0.lock().await;
        match guard.get(session_id) {
            Some(session) => {
                let max = context_count.min(session.max_context);
                let len = session.history.len();
                let skip = if len > max * 2 { len - max * 2 } else { 0 };
                session.history[skip..].to_vec()
            }
            None => Vec::new(),
        }
    };

    // Build contents array
    let mut contents = serde_json::json!([]);
    let contents_arr = contents.as_array_mut().unwrap();

    // Add history turns (text only)
    for (role, text) in &history {
        contents_arr.push(serde_json::json!({
            "role": role,
            "parts": [{ "text": text }]
        }));
    }

    // Current turn: audio + instruction
    contents_arr.push(serde_json::json!({
        "role": "user",
        "parts": [
            {
                "inlineData": {
                    "mimeType": "audio/wav",
                    "data": audio_base64_wav
                }
            },
            {
                "text": format!("Transcribe and translate this audio from {} to {}.", source_name, target_name)
            }
        ]
    }));

    // Build request body
    let request_body = serde_json::json!({
        "systemInstruction": {
            "parts": [{ "text": system_prompt }]
        },
        "contents": contents,
        "generationConfig": {
            "temperature": 0.3
        }
    });

    // Build URL: {base_url}/models/{model}:streamGenerateContent?alt=sse
    // The base_url may or may not end with a slash
    let base = base_url.trim_end_matches('/');
    let url = format!("{}/models/{}:streamGenerateContent?alt=sse", base, model);

    log::info!(
        "[{}] gemini_vad: POST {} (history_turns={}, audio_len={})",
        session_id,
        url,
        history.len(),
        audio_base64_wav.len()
    );

    // Build HTTP client
    let mut headers = reqwest::header::HeaderMap::new();
    if !api_key.is_empty() {
        let value = reqwest::header::HeaderValue::from_str(&format!("Bearer {}", api_key))
            .map_err(|e| e.to_string())?;
        headers.insert(reqwest::header::AUTHORIZATION, value);
    }
    let client = reqwest::Client::builder()
        .default_headers(headers)
        .build()
        .map_err(|e| e.to_string())?;

    // Send request
    let response = client
        .post(&url)
        .json(&request_body)
        .send()
        .await
        .map_err(|e| format!("Gemini request failed: {}", e))?;

    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        let err_msg = format!("Gemini API error {}: {}", status, body.chars().take(500).collect::<String>());
        log::error!("[{}] gemini_vad: {}", session_id, err_msg);
        app.emit(
            &format!("gemini-vad:{}:error", session_id),
            serde_json::json!({ "error": err_msg }),
        ).ok();
        return Err(err_msg);
    }

    // Stream SSE response
    let mut stream = response.bytes_stream();
    let mut buffer = String::new();
    let mut accumulated = String::new();
    let delta_event = format!("gemini-vad:{}:delta", session_id);

    while let Some(chunk_result) = stream.next().await {
        let chunk = chunk_result.map_err(|e| format!("SSE stream error: {}", e))?;
        buffer.push_str(&String::from_utf8_lossy(&chunk));

        // Process complete SSE lines (separated by double newline)
        while let Some(pos) = buffer.find('\n') {
            let line = buffer[..pos].to_string();
            buffer = buffer[pos + 1..].to_string();

            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }

            if let Some(data) = trimmed.strip_prefix("data: ") {
                // Skip [DONE] marker
                if data.trim() == "[DONE]" {
                    continue;
                }

                if let Ok(json) = serde_json::from_str::<serde_json::Value>(data) {
                    // Extract text from candidates[0].content.parts[0].text
                    if let Some(text) = json
                        .pointer("/candidates/0/content/parts/0/text")
                        .and_then(|v| v.as_str())
                    {
                        if !text.is_empty() {
                            accumulated.push_str(text);
                            app.emit(&delta_event, serde_json::json!({ "text": text })).ok();
                        }
                    }

                    // Check for error in response
                    if let Some(error) = json.get("error") {
                        let err_msg = format!("Gemini stream error: {}", error);
                        log::error!("[{}] gemini_vad: {}", session_id, err_msg);
                        app.emit(
                            &format!("gemini-vad:{}:error", session_id),
                            serde_json::json!({ "error": err_msg }),
                        ).ok();
                        return Err(err_msg);
                    }
                }
            }
        }
    }

    // Parse accumulated text for [Original] and [Translation]
    let (original, translation) = parse_response(&accumulated);

    log::info!(
        "[{}] gemini_vad: done. original=\"{}\" translation=\"{}\"",
        session_id,
        original.chars().take(80).collect::<String>(),
        translation.chars().take(80).collect::<String>()
    );

    // Emit done event
    app.emit(
        &format!("gemini-vad:{}:done", session_id),
        serde_json::json!({
            "text": accumulated,
            "original": original,
            "translation": translation
        }),
    ).ok();

    // Update history (store text-only, drop audio)
    if !original.is_empty() {
        let mut guard = state.0.lock().await;
        if let Some(session) = guard.get_mut(session_id) {
            // User turn: the original text
            session.history.push(("user".to_string(), original.clone()));
            // Model turn: the full response
            session.history.push(("model".to_string(), accumulated));

            // Trim history to max context (each turn is 2 entries: user + model)
            let max_entries = session.max_context * 2;
            if session.history.len() > max_entries {
                let excess = session.history.len() - max_entries;
                session.history.drain(..excess);
            }
        }
    }

    Ok(())
}

/// Parse Gemini response to extract [Original] and [Translation] fields.
/// Handles multiple sentence pairs by concatenating them.
fn parse_response(text: &str) -> (String, String) {
    let mut originals = Vec::new();
    let mut translations = Vec::new();

    for line in text.lines() {
        let trimmed = line.trim();
        if let Some(content) = trimmed.strip_prefix("[Original]:") {
            originals.push(content.trim().to_string());
        } else if let Some(content) = trimmed.strip_prefix("[Translation]:") {
            translations.push(content.trim().to_string());
        } else if trimmed == "[Empty]" {
            return (String::new(), String::new());
        }
    }

    let original = originals.join(" ");
    let translation = translations.join(" ");
    (original, translation)
}
