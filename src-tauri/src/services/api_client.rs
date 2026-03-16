use serde::{Deserialize, Serialize};

/// Shared HTTP client utilities for calling the AI Core Proxy API.

/// Build an HTTP client with optional Bearer token authentication.
fn create_http_client(api_key: &str) -> Result<reqwest::Client, String> {
    if !api_key.is_empty() {
        let mut headers = reqwest::header::HeaderMap::new();
        let value = reqwest::header::HeaderValue::from_str(&format!("Bearer {}", api_key))
            .map_err(|e| e.to_string())?;
        headers.insert(reqwest::header::AUTHORIZATION, value);
        reqwest::Client::builder()
            .default_headers(headers)
            .build()
            .map_err(|e| e.to_string())
    } else {
        Ok(reqwest::Client::new())
    }
}

#[derive(Debug, Serialize)]
struct ChatMessage {
    role: String,
    content: String,
}

#[derive(Debug, Serialize)]
struct ChatRequest {
    model: String,
    messages: Vec<ChatMessage>,
    temperature: f32,
}

#[derive(Debug, Deserialize)]
struct ChatChoice {
    message: ChatChoiceMessage,
}

#[derive(Debug, Deserialize)]
struct ChatChoiceMessage {
    content: String,
}

#[derive(Debug, Deserialize)]
struct ChatResponse {
    choices: Vec<ChatChoice>,
}

/// Translate text via Chat Completions API.
/// `context` is an optional list of (original, translated) pairs for conversation continuity.
pub async fn translate_text(
    base_url: &str,
    api_key: &str,
    text: &str,
    source_language: &str,
    target_language: &str,
    model: &str,
    context: &[(String, String)],
) -> Result<String, String> {
    let source_lang = if source_language == "auto" {
        "the source language"
    } else {
        source_language
    };

    let mut messages = vec![
        ChatMessage {
            role: "system".to_string(),
            content: format!(
                "You are a professional translator. Translate the following text from {} to {}. \
                 Output ONLY the translation, nothing else. \
                 Preserve technical terms, acronyms, product names, and proper nouns in their original English form \
                 (e.g. API, SDK, Kubernetes, Sprint, CI/CD, SAP, HANA, Pull Request). \
                 Use prior conversation context to maintain consistency in terminology and style.",
                source_lang, target_language
            ),
        },
    ];

    // Append recent conversation pairs as context
    for (orig, trans) in context {
        messages.push(ChatMessage {
            role: "user".to_string(),
            content: orig.clone(),
        });
        messages.push(ChatMessage {
            role: "assistant".to_string(),
            content: trans.clone(),
        });
    }

    // The actual text to translate
    messages.push(ChatMessage {
        role: "user".to_string(),
        content: text.to_string(),
    });

    let client = create_http_client(api_key)?;
    let resp = client
        .post(format!("{}/v1/chat/completions", base_url))
        .json(&ChatRequest {
            model: model.to_string(),
            messages,
            temperature: 0.3,
        })
        .send()
        .await
        .map_err(|e| format!("Translation request failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Translation API error: {} - {}", status, body));
    }

    let chat_resp: ChatResponse = resp.json().await.map_err(|e| format!("Failed to parse response: {}", e))?;
    let translated = chat_resp.choices.first()
        .map(|c| c.message.content.trim().to_string())
        .unwrap_or_default();
    Ok(translated)
}

/// Transcribe audio via Whisper API (multipart upload)
pub async fn transcribe_audio(
    base_url: &str,
    api_key: &str,
    audio_base64: &str,
    language: &str,
) -> Result<String, String> {
    let audio_bytes = base64::Engine::decode(
        &base64::engine::general_purpose::STANDARD,
        audio_base64,
    ).map_err(|e| format!("Failed to decode audio base64: {}", e))?;

    let part = reqwest::multipart::Part::bytes(audio_bytes)
        .file_name("audio.wav")
        .mime_str("audio/wav")
        .map_err(|e| e.to_string())?;

    let form = reqwest::multipart::Form::new()
        .text("model", "whisper-1")
        .text("language", language.to_string())
        .part("file", part);

    let client = create_http_client(api_key)?;
    let resp = client
        .post(format!("{}/v1/audio/transcriptions", base_url))
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("Transcription request failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Transcription API error: {} - {}", status, body));
    }

    #[derive(Deserialize)]
    struct TranscriptionResponse {
        text: String,
    }

    let result: TranscriptionResponse = resp.json().await.map_err(|e| format!("Failed to parse transcription: {}", e))?;
    Ok(result.text)
}

/// Synthesize speech via TTS API, returns PCM audio as base64
pub async fn tts_synthesize(
    base_url: &str,
    api_key: &str,
    text: &str,
    voice: &str,
    model: &str,
    speed: f32,
) -> Result<String, String> {
    let client = create_http_client(api_key)?;
    let resp = client
        .post(format!("{}/v1/audio/speech", base_url))
        .json(&serde_json::json!({
            "model": model,
            "input": text,
            "voice": voice,
            "speed": speed,
            "response_format": "pcm"
        }))
        .send()
        .await
        .map_err(|e| format!("TTS request failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("TTS API error: {} - {}", status, body));
    }

    let bytes = resp.bytes().await.map_err(|e| format!("Failed to read TTS response: {}", e))?;
    use base64::Engine;
    Ok(base64::engine::general_purpose::STANDARD.encode(&bytes))
}

/// Generate meeting summary via Chat Completions API
pub async fn generate_summary(
    base_url: &str,
    api_key: &str,
    transcript_text: &str,
    model: &str,
) -> Result<serde_json::Value, String> {
    let client = create_http_client(api_key)?;
    let resp = client
        .post(format!("{}/v1/chat/completions", base_url))
        .json(&ChatRequest {
            model: model.to_string(),
            messages: vec![
                ChatMessage {
                    role: "system".to_string(),
                    content: r#"You are a meeting assistant. Analyze the following bilingual meeting transcript and provide a structured summary in BOTH English and Chinese.

You MUST respond with ONLY a valid JSON object (no markdown fences, no extra text) containing these fields:

English version:
- "keyPoints": array of key discussion points in English (strings)
- "actionItems": array of action items in English (strings)
- "fullSummary": a comprehensive markdown summary in English

Chinese version (keep English technical terms, proper nouns, and abbreviations as-is):
- "keyPointsZh": array of key discussion points in Chinese (strings)
- "actionItemsZh": array of action items in Chinese (strings)
- "fullSummaryZh": a comprehensive markdown summary in Chinese

Be thorough and professional. In the Chinese version, preserve all English technical terms (e.g. API, SDK, Sprint, PR, CI/CD, Kubernetes), product names, and abbreviations — do not translate them."#.to_string(),
                },
                ChatMessage {
                    role: "user".to_string(),
                    content: transcript_text.to_string(),
                },
            ],
            temperature: 0.3,
        })
        .send()
        .await
        .map_err(|e| format!("Summary request failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Summary API error: {} - {}", status, body));
    }

    let chat_resp: ChatResponse = resp.json().await.map_err(|e| format!("Failed to parse summary response: {}", e))?;
    let mut content = chat_resp.choices.first()
        .map(|c| c.message.content.trim().to_string())
        .unwrap_or_else(|| "{}".to_string());

    // Strip markdown code fences if present
    if content.starts_with("```") {
        if let Some(start) = content.find('\n') {
            content = content[start + 1..].to_string();
        }
        if content.ends_with("```") {
            content = content[..content.len() - 3].trim().to_string();
        }
    }

    let parsed: serde_json::Value = serde_json::from_str(&content)
        .map_err(|e| format!("Failed to parse summary JSON: {} — raw: {}", e, content))?;
    Ok(parsed)
}
