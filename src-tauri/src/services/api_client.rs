use serde::{Deserialize, Serialize};

/// Shared HTTP client utilities for calling the AI Core Proxy API.

/// Attempt to repair common JSON issues from LLM output:
/// - Literal newlines/tabs inside string values (invalid in JSON, must be \n / \t)
fn repair_json_string(raw: &str) -> String {
    let mut result = String::with_capacity(raw.len());
    let mut in_string = false;
    let mut chars = raw.chars().peekable();
    while let Some(ch) = chars.next() {
        if in_string {
            match ch {
                '\\' => {
                    // Preserve escape sequences as-is
                    result.push('\\');
                    if let Some(&next) = chars.peek() {
                        result.push(next);
                        chars.next();
                    }
                }
                '"' => {
                    result.push('"');
                    in_string = false;
                }
                '\n' => result.push_str("\\n"),
                '\r' => result.push_str("\\r"),
                '\t' => result.push_str("\\t"),
                _ => result.push(ch),
            }
        } else {
            if ch == '"' {
                in_string = true;
            }
            result.push(ch);
        }
    }
    result
}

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

/// Detect whether the base URL points to a Gemini-compatible endpoint.
fn is_gemini_endpoint(base_url: &str) -> bool {
    base_url.contains("/google/")
}

/// Detect whether the base URL points to an Anthropic-compatible endpoint.
fn is_anthropic_endpoint(base_url: &str) -> bool {
    base_url.contains("/anthropic/")
}

// ─── OpenAI Chat Completions structs ───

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

// ─── Gemini generateContent structs ───

#[derive(Debug, Serialize)]
struct GeminiPart {
    text: String,
}

// ─── Anthropic Messages API structs ───

#[derive(Debug, Serialize)]
struct AnthropicMessage {
    role: String,
    content: String,
}

#[derive(Debug, Serialize)]
struct AnthropicRequest {
    model: String,
    max_tokens: u32,
    system: String,
    messages: Vec<AnthropicMessage>,
}

#[derive(Debug, Deserialize)]
struct AnthropicContentBlock {
    text: String,
}

#[derive(Debug, Deserialize)]
struct AnthropicResponse {
    content: Vec<AnthropicContentBlock>,
}

#[derive(Debug, Serialize)]
struct GeminiContent {
    role: String,
    parts: Vec<GeminiPart>,
}

#[derive(Debug, Serialize)]
struct GeminiSystemInstruction {
    parts: Vec<GeminiPart>,
}

#[derive(Debug, Serialize)]
struct GeminiGenerationConfig {
    temperature: f32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct GeminiRequest {
    system_instruction: GeminiSystemInstruction,
    contents: Vec<GeminiContent>,
    generation_config: GeminiGenerationConfig,
}

#[derive(Debug, Deserialize)]
struct GeminiResponsePart {
    text: String,
}

#[derive(Debug, Deserialize)]
struct GeminiCandidateContent {
    parts: Vec<GeminiResponsePart>,
}

#[derive(Debug, Deserialize)]
struct GeminiCandidate {
    content: GeminiCandidateContent,
}

#[derive(Debug, Deserialize)]
struct GeminiResponse {
    candidates: Vec<GeminiCandidate>,
}

/// Translate text via Chat Completions API (OpenAI) or generateContent API (Gemini).
/// Auto-detects format from the base_url.
/// `context` is an optional list of (original, translated) pairs for conversation continuity.
pub async fn translate_text(
    base_url: &str,
    api_key: &str,
    text: &str,
    source_language: &str,
    target_language: &str,
    model: &str,
    context: &[(String, String)],
    custom_prompt: &str,
) -> Result<String, String> {
    let source_lang = if source_language == "auto" {
        "the source language"
    } else {
        source_language
    };

    let system_prompt = if custom_prompt.is_empty() {
        format!(
            "You are a professional translator. Translate the following text from {} to {}. \
             Output ONLY the translation, nothing else. \
             Preserve technical terms, acronyms, product names, and proper nouns in their original English form \
             (e.g. API, SDK, Kubernetes, Sprint, CI/CD, SAP, HANA, Pull Request). \
             Use prior conversation context to maintain consistency in terminology and style.",
            source_lang, target_language
        )
    } else {
        custom_prompt
            .replace("{source}", source_lang)
            .replace("{target}", target_language)
    };

    let client = create_http_client(api_key)?;

    if is_gemini_endpoint(base_url) {
        // ─── Gemini generateContent format ───
        let mut contents: Vec<GeminiContent> = Vec::new();

        // Append context pairs
        for (orig, trans) in context {
            contents.push(GeminiContent {
                role: "user".to_string(),
                parts: vec![GeminiPart { text: orig.clone() }],
            });
            contents.push(GeminiContent {
                role: "model".to_string(),
                parts: vec![GeminiPart { text: trans.clone() }],
            });
        }

        // The actual text to translate
        contents.push(GeminiContent {
            role: "user".to_string(),
            parts: vec![GeminiPart { text: text.to_string() }],
        });

        let gemini_req = GeminiRequest {
            system_instruction: GeminiSystemInstruction {
                parts: vec![GeminiPart { text: system_prompt }],
            },
            contents,
            generation_config: GeminiGenerationConfig { temperature: 0.3 },
        };

        let url = format!("{}/models/{}:generateContent", base_url, model);
        let resp = client
            .post(&url)
            .json(&gemini_req)
            .send()
            .await
            .map_err(|e| format!("Translation request failed: {}", e))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("Translation API error: {} - {}", status, body));
        }

        let gemini_resp: GeminiResponse = resp.json().await
            .map_err(|e| format!("Failed to parse Gemini response: {}", e))?;
        let translated = gemini_resp.candidates.first()
            .and_then(|c| c.content.parts.first())
            .map(|p| p.text.trim().to_string())
            .unwrap_or_default();
        Ok(translated)
    } else {
        // ─── OpenAI Chat Completions format ───
        let mut messages = vec![
            ChatMessage {
                role: "system".to_string(),
                content: system_prompt,
            },
        ];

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

        messages.push(ChatMessage {
            role: "user".to_string(),
            content: text.to_string(),
        });

        let resp = client
            .post(format!("{}/chat/completions", base_url))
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

        let chat_resp: ChatResponse = resp.json().await
            .map_err(|e| format!("Failed to parse response: {}", e))?;
        let translated = chat_resp.choices.first()
            .map(|c| c.message.content.trim().to_string())
            .unwrap_or_default();
        Ok(translated)
    }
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

/// Transcribe audio from raw file bytes via Whisper API (multipart upload)
pub async fn transcribe_audio_file(
    base_url: &str,
    api_key: &str,
    file_bytes: Vec<u8>,
    file_name: &str,
    mime_type: &str,
    language: &str,
) -> Result<String, String> {
    let part = reqwest::multipart::Part::bytes(file_bytes)
        .file_name(file_name.to_string())
        .mime_str(mime_type)
        .map_err(|e| e.to_string())?;

    let mut form = reqwest::multipart::Form::new()
        .text("model", "whisper-1")
        .part("file", part);

    // Omit language field for auto-detect
    if !language.is_empty() && language != "auto" {
        form = form.text("language", language.to_string());
    }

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

/// Synthesize speech via Qwen TTS API, returns PCM16 audio as base64.
/// Requests WAV format and decodes via hound to normalize to PCM16 LE.
pub async fn tts_synthesize_qwen(
    tts_url: &str,
    tts_api_key: &str,
    text: &str,
    voice: &str,
    speed: f32,
    language: &str,
) -> Result<String, String> {
    let client = create_http_client(tts_api_key)?;

    let mut body = serde_json::json!({
        "input": text,
        "voice": voice,
        "speed": speed,
        "response_format": "wav"
    });
    if !language.is_empty() {
        body["language"] = serde_json::Value::String(language.to_string());
    }

    let resp = client
        .post(format!("{}/v1/audio/speech", tts_url.trim_end_matches('/')))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Qwen TTS request failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Qwen TTS API error: {} - {}", status, body));
    }

    let wav_bytes = resp.bytes().await
        .map_err(|e| format!("Failed to read Qwen TTS response: {}", e))?;

    // Decode WAV to PCM16 LE using hound
    let cursor = std::io::Cursor::new(&wav_bytes[..]);
    let mut reader = hound::WavReader::new(cursor)
        .map_err(|e| format!("Failed to parse WAV: {}", e))?;
    let spec = reader.spec();

    let pcm16_bytes: Vec<u8> = match spec.sample_format {
        hound::SampleFormat::Float => {
            let mut out = Vec::new();
            for s in reader.samples::<f32>() {
                let s = s.map_err(|e| format!("WAV sample error: {}", e))?;
                let clamped = s.max(-1.0).min(1.0);
                let i16_val = (clamped * 32767.0) as i16;
                out.extend_from_slice(&i16_val.to_le_bytes());
            }
            out
        }
        hound::SampleFormat::Int => {
            match spec.bits_per_sample {
                16 => {
                    let mut out = Vec::new();
                    for s in reader.samples::<i16>() {
                        let s = s.map_err(|e| format!("WAV sample error: {}", e))?;
                        out.extend_from_slice(&s.to_le_bytes());
                    }
                    out
                }
                24 | 32 => {
                    let shift = spec.bits_per_sample - 16;
                    let mut out = Vec::new();
                    for s in reader.samples::<i32>() {
                        let s = s.map_err(|e| format!("WAV sample error: {}", e))?;
                        let i16_val = (s >> shift) as i16;
                        out.extend_from_slice(&i16_val.to_le_bytes());
                    }
                    out
                }
                _ => return Err(format!("Unsupported WAV bit depth: {}", spec.bits_per_sample)),
            }
        }
    };

    use base64::Engine;
    Ok(base64::engine::general_purpose::STANDARD.encode(&pcm16_bytes))
}

/// Synthesize speech using Qwen TTS with sentence splitting.
/// Splits text by punctuation and calls /v1/audio/speech for each sentence,
/// then concatenates the PCM16 results.
pub async fn tts_synthesize_qwen_split(
    tts_url: &str,
    tts_api_key: &str,
    text: &str,
    voice: &str,
    speed: f32,
    language: &str,
) -> Result<String, String> {
    use base64::Engine;

    // Split by sentence-ending punctuation (Chinese/English/Japanese)
    let sentences = split_by_sentence(text);
    if sentences.is_empty() {
        return Ok(base64::engine::general_purpose::STANDARD.encode(&[]));
    }

    eprintln!("[TTS-split] {} sentences from text ({} chars)", sentences.len(), text.len());

    let mut all_pcm16: Vec<u8> = Vec::new();
    for (i, sentence) in sentences.iter().enumerate() {
        eprintln!("[TTS-split] [{}/{}] \"{}\"", i + 1, sentences.len(), &sentence[..sentence.len().min(60)]);
        let pcm16_b64 = tts_synthesize_qwen(tts_url, tts_api_key, sentence, voice, speed, language).await?;
        let pcm16 = base64::engine::general_purpose::STANDARD
            .decode(&pcm16_b64)
            .map_err(|e| format!("base64 decode error: {}", e))?;
        all_pcm16.extend_from_slice(&pcm16);
    }

    eprintln!("[TTS-split] total PCM16: {} bytes, {:.2}s @ 24kHz", all_pcm16.len(), all_pcm16.len() as f64 / 2.0 / 24000.0);
    Ok(base64::engine::general_purpose::STANDARD.encode(&all_pcm16))
}

/// Split text into sentences by punctuation marks.
fn split_by_sentence(text: &str) -> Vec<String> {
    let mut sentences = Vec::new();
    let mut current = String::new();

    for ch in text.chars() {
        current.push(ch);
        if matches!(ch, '。' | '！' | '？' | '.' | '!' | '?' | '；' | ';' | '\n') {
            let trimmed = current.trim().to_string();
            if !trimmed.is_empty() {
                sentences.push(trimmed);
            }
            current.clear();
        }
    }
    // Remaining text
    let trimmed = current.trim().to_string();
    if !trimmed.is_empty() {
        sentences.push(trimmed);
    }
    sentences
}

/// List registered speakers on the Qwen TTS server.
pub async fn tts_list_speakers(
    tts_url: &str,
    tts_api_key: &str,
) -> Result<serde_json::Value, String> {
    let client = create_http_client(tts_api_key)?;
    let resp = client
        .get(format!("{}/v1/speakers", tts_url.trim_end_matches('/')))
        .send()
        .await
        .map_err(|e| format!("List speakers failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("List speakers API error: {} - {}", status, body));
    }

    resp.json().await.map_err(|e| format!("Failed to parse speakers response: {}", e))
}

/// Register a voice clone speaker on the Qwen TTS server.
pub async fn tts_register_speaker(
    tts_url: &str,
    tts_api_key: &str,
    name: &str,
    ref_audio_bytes: Vec<u8>,
    ref_text: &str,
) -> Result<serde_json::Value, String> {
    let client = create_http_client(tts_api_key)?;
    let audio_part = reqwest::multipart::Part::bytes(ref_audio_bytes)
        .file_name("ref_audio.wav")
        .mime_str("audio/wav")
        .map_err(|e| e.to_string())?;
    let form = reqwest::multipart::Form::new()
        .text("name", name.to_string())
        .text("ref_text", ref_text.to_string())
        .part("ref_audio", audio_part);

    let resp = client
        .post(format!("{}/v1/speakers", tts_url.trim_end_matches('/')))
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("Register speaker failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Register speaker API error: {} - {}", status, body));
    }

    resp.json().await.map_err(|e| format!("Failed to parse register response: {}", e))
}

/// Generate meeting summary via Chat Completions API (OpenAI), generateContent API (Gemini), or Messages API (Anthropic).
pub async fn generate_summary(
    base_url: &str,
    api_key: &str,
    transcript_text: &str,
    model: &str,
) -> Result<serde_json::Value, String> {
    let system_prompt = r#"You are a meeting assistant. Analyze the following meeting transcript and provide a structured summary in English.

You MUST respond with ONLY a valid JSON object (no markdown fences, no extra text) containing these fields:

- "keyPoints": array of key discussion points in English (strings)
- "actionItems": array of action items in English (strings)
- "fullSummary": a comprehensive markdown summary in English

Be thorough and professional. Preserve all technical terms, acronyms, product names, and proper nouns."#;

    let client = create_http_client(api_key)?;

    let mut content = if is_anthropic_endpoint(base_url) {
        // ─── Anthropic Messages API format ───
        let anthropic_req = AnthropicRequest {
            model: model.to_string(),
            max_tokens: 8192,
            system: system_prompt.to_string(),
            messages: vec![AnthropicMessage {
                role: "user".to_string(),
                content: transcript_text.to_string(),
            }],
        };

        let url = format!("{}/messages", base_url.trim_end_matches('/'));
        let resp = client
            .post(&url)
            .json(&anthropic_req)
            .send()
            .await
            .map_err(|e| format!("Summary request failed: {}", e))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("Summary API error: {} - {}", status, body));
        }

        let anthropic_resp: AnthropicResponse = resp.json().await
            .map_err(|e| format!("Failed to parse Anthropic summary response: {}", e))?;
        anthropic_resp.content.first()
            .map(|b| b.text.trim().to_string())
            .unwrap_or_else(|| "{}".to_string())
    } else if is_gemini_endpoint(base_url) {
        // ─── Gemini generateContent format ───
        let gemini_req = GeminiRequest {
            system_instruction: GeminiSystemInstruction {
                parts: vec![GeminiPart { text: system_prompt.to_string() }],
            },
            contents: vec![GeminiContent {
                role: "user".to_string(),
                parts: vec![GeminiPart { text: transcript_text.to_string() }],
            }],
            generation_config: GeminiGenerationConfig { temperature: 0.3 },
        };

        let url = format!("{}/models/{}:generateContent", base_url, model);
        let resp = client
            .post(&url)
            .json(&gemini_req)
            .send()
            .await
            .map_err(|e| format!("Summary request failed: {}", e))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("Summary API error: {} - {}", status, body));
        }

        let gemini_resp: GeminiResponse = resp.json().await
            .map_err(|e| format!("Failed to parse Gemini summary response: {}", e))?;
        gemini_resp.candidates.first()
            .and_then(|c| c.content.parts.first())
            .map(|p| p.text.trim().to_string())
            .unwrap_or_else(|| "{}".to_string())
    } else {
        // ─── OpenAI Chat Completions format ───
        let resp = client
            .post(format!("{}/chat/completions", base_url))
            .json(&ChatRequest {
                model: model.to_string(),
                messages: vec![
                    ChatMessage {
                        role: "system".to_string(),
                        content: system_prompt.to_string(),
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

        let chat_resp: ChatResponse = resp.json().await
            .map_err(|e| format!("Failed to parse summary response: {}", e))?;
        chat_resp.choices.first()
            .map(|c| c.message.content.trim().to_string())
            .unwrap_or_else(|| "{}".to_string())
    };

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
        .or_else(|_| {
            let repaired = repair_json_string(&content);
            serde_json::from_str(&repaired)
        })
        .map_err(|e| format!("Failed to parse summary JSON: {} — raw: {}", e, content))?;
    Ok(parsed)
}

pub async fn translate_summary(
    base_url: &str,
    api_key: &str,
    summary_json: &str,
    model: &str,
    target_language: &str,
) -> Result<serde_json::Value, String> {
    let system_prompt = format!(
        r#"You are a professional translator. Translate the following meeting summary from English to {lang}.

You MUST respond using EXACTLY this XML format (no JSON, no markdown fences):

<key_points>
- translated point 1
- translated point 2
</key_points>
<action_items>
- translated item 1
- translated item 2
</action_items>
<full_summary>
translated markdown summary here
</full_summary>

Rules:
- Each bullet in key_points and action_items starts with "- "
- The full_summary can contain markdown formatting
- Preserve all English technical terms (e.g. API, SDK, Sprint, PR, CI/CD, Kubernetes), product names, and abbreviations — do not translate them"#,
        lang = target_language
    );

    let client = create_http_client(api_key)?;

    let content = if is_anthropic_endpoint(base_url) {
        let anthropic_req = AnthropicRequest {
            model: model.to_string(),
            max_tokens: 8192,
            system: system_prompt.to_string(),
            messages: vec![AnthropicMessage {
                role: "user".to_string(),
                content: summary_json.to_string(),
            }],
        };
        let url = format!("{}/messages", base_url.trim_end_matches('/'));
        let resp = client.post(&url).json(&anthropic_req).send().await
            .map_err(|e| format!("Translate request failed: {}", e))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("Translate API error: {} - {}", status, body));
        }
        let anthropic_resp: AnthropicResponse = resp.json().await
            .map_err(|e| format!("Failed to parse translate response: {}", e))?;
        anthropic_resp.content.first()
            .map(|b| b.text.trim().to_string())
            .unwrap_or_default()
    } else if is_gemini_endpoint(base_url) {
        let gemini_req = GeminiRequest {
            system_instruction: GeminiSystemInstruction {
                parts: vec![GeminiPart { text: system_prompt.to_string() }],
            },
            contents: vec![GeminiContent {
                role: "user".to_string(),
                parts: vec![GeminiPart { text: summary_json.to_string() }],
            }],
            generation_config: GeminiGenerationConfig { temperature: 0.3 },
        };
        let url = format!("{}/models/{}:generateContent", base_url, model);
        let resp = client.post(&url).json(&gemini_req).send().await
            .map_err(|e| format!("Translate request failed: {}", e))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("Translate API error: {} - {}", status, body));
        }
        let gemini_resp: GeminiResponse = resp.json().await
            .map_err(|e| format!("Failed to parse translate response: {}", e))?;
        gemini_resp.candidates.first()
            .and_then(|c| c.content.parts.first())
            .map(|p| p.text.trim().to_string())
            .unwrap_or_default()
    } else {
        let resp = client
            .post(format!("{}/chat/completions", base_url))
            .json(&ChatRequest {
                model: model.to_string(),
                messages: vec![
                    ChatMessage { role: "system".to_string(), content: system_prompt.to_string() },
                    ChatMessage { role: "user".to_string(), content: summary_json.to_string() },
                ],
                temperature: 0.3,
            })
            .send().await
            .map_err(|e| format!("Translate request failed: {}", e))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("Translate API error: {} - {}", status, body));
        }
        let chat_resp: ChatResponse = resp.json().await
            .map_err(|e| format!("Failed to parse translate response: {}", e))?;
        chat_resp.choices.first()
            .map(|c| c.message.content.trim().to_string())
            .unwrap_or_default()
    };

    // Parse XML-tagged response
    let extract_tag = |tag: &str| -> String {
        let open = format!("<{}>", tag);
        let close = format!("</{}>", tag);
        content.find(&open)
            .and_then(|start| {
                let after = start + open.len();
                content[after..].find(&close).map(|end| {
                    content[after..after + end].trim().to_string()
                })
            })
            .unwrap_or_default()
    };

    let key_points_raw = extract_tag("key_points");
    let action_items_raw = extract_tag("action_items");
    let full_summary = extract_tag("full_summary");

    let parse_bullets = |raw: &str| -> Vec<String> {
        raw.lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty())
            .map(|l| l.strip_prefix("- ").unwrap_or(l).to_string())
            .collect()
    };

    let result = serde_json::json!({
        "translatedKeyPoints": parse_bullets(&key_points_raw),
        "translatedActionItems": parse_bullets(&action_items_raw),
        "translatedFullSummary": full_summary,
    });

    Ok(result)
}
