use std::collections::HashMap;
use std::io::Cursor;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

/// Per-session state for local Whisper transcription.
pub struct WhisperSession {
    ctx: Arc<WhisperContext>,
    /// Translation context: (original, translation) pairs.
    history: Vec<(String, String)>,
    max_context: usize,
}

/// Shared state for all Whisper sessions.
pub struct WhisperState(pub Arc<Mutex<HashMap<String, WhisperSession>>>);

impl Clone for WhisperState {
    fn clone(&self) -> Self {
        Self(Arc::clone(&self.0))
    }
}

impl WhisperState {
    pub fn new() -> Self {
        Self(Arc::new(Mutex::new(HashMap::new())))
    }
}

/// Get the models directory path.
pub fn get_models_dir() -> PathBuf {
    dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("com.voicebridge.app")
        .join("models")
}

/// Get the full path for a model file.
fn model_path(model: &str) -> PathBuf {
    get_models_dir().join(format!("ggml-{}.bin", model))
}

/// Check if a model file exists and return its size.
pub fn check_model(model: &str) -> (bool, u64) {
    let path = model_path(model);
    match std::fs::metadata(&path) {
        Ok(meta) => (true, meta.len()),
        Err(_) => (false, 0),
    }
}

/// Delete a model file.
pub fn delete_model(model: &str) -> Result<(), String> {
    let path = model_path(model);
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("Failed to delete model: {}", e))?;
    }
    Ok(())
}

/// Download a model from Hugging Face with progress events.
/// Tries the main URL first, falls back to hf-mirror.com if the primary fails.
pub async fn download_model(model: &str, app: &AppHandle) -> Result<(), String> {
    use futures_util::StreamExt;

    let urls = [
        format!(
            "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-{}.bin",
            model
        ),
        format!(
            "https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-{}.bin",
            model
        ),
    ];
    let dir = get_models_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create models dir: {}", e))?;

    let dest = model_path(model);
    let partial = dir.join(format!("ggml-{}.bin.partial", model));

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(600))
        .connect_timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let mut last_error = String::new();
    for url in &urls {
        log::info!("whisper: downloading model '{}' from {}", model, url);

        let response = match client.get(url).send().await {
            Ok(r) => r,
            Err(e) => {
                last_error = format!("Download request failed ({}): {}", url, e);
                log::warn!("whisper: {}", last_error);
                continue;
            }
        };

        if !response.status().is_success() {
            last_error = format!("Download failed with status {} ({})", response.status(), url);
            log::warn!("whisper: {}", last_error);
            continue;
        }

        let total = response.content_length().unwrap_or(0);
        let mut stream = response.bytes_stream();
        let mut file = tokio::fs::File::create(&partial)
            .await
            .map_err(|e| format!("Failed to create file: {}", e))?;

        let mut downloaded: u64 = 0;
        let mut last_pct: u64 = 0;
        let mut stream_error = false;

        use tokio::io::AsyncWriteExt;
        while let Some(chunk_result) = stream.next().await {
            match chunk_result {
                Ok(chunk) => {
                    file.write_all(&chunk)
                        .await
                        .map_err(|e| format!("Write error: {}", e))?;
                    downloaded += chunk.len() as u64;

                    // Emit progress at most every 1%
                    let pct = if total > 0 {
                        (downloaded * 100) / total
                    } else {
                        0
                    };
                    if pct > last_pct || (total > 0 && downloaded == total) {
                        last_pct = pct;
                        app.emit(
                            "whisper:model-download:progress",
                            serde_json::json!({
                                "model": model,
                                "downloaded": downloaded,
                                "total": total,
                                "percent": pct
                            }),
                        )
                        .ok();
                    }
                }
                Err(e) => {
                    last_error = format!("Download stream error ({}): {}", url, e);
                    log::warn!("whisper: {}", last_error);
                    stream_error = true;
                    break;
                }
            }
        }

        // Clean up partial file on stream error and try next URL
        if stream_error {
            drop(file);
            tokio::fs::remove_file(&partial).await.ok();
            continue;
        }

        file.flush()
            .await
            .map_err(|e| format!("Flush error: {}", e))?;
        drop(file);

        // Atomic rename
        tokio::fs::rename(&partial, &dest)
            .await
            .map_err(|e| format!("Rename error: {}", e))?;

        log::info!(
            "whisper: model '{}' downloaded ({} bytes)",
            model,
            downloaded
        );
        app.emit(
            "whisper:model-download:done",
            serde_json::json!({ "model": model, "size": downloaded }),
        )
        .ok();

        return Ok(());
    }

    // All URLs failed
    let err = format!("All download sources failed. Last error: {}", last_error);
    app.emit(
        "whisper:model-download:error",
        serde_json::json!({ "model": model, "error": err }),
    )
    .ok();
    Err(err)
}

/// Start a whisper session: load model into memory.
pub async fn start_session(
    state: &WhisperState,
    session_id: &str,
    model: &str,
    context_count: usize,
) -> Result<(), String> {
    let path = model_path(model);
    if !path.exists() {
        return Err(format!(
            "Model '{}' not found. Please download it first.",
            model
        ));
    }

    let path_str = path.to_string_lossy().to_string();

    // Load model in a blocking thread (CPU-heavy)
    let ctx = tokio::task::spawn_blocking(move || {
        WhisperContext::new_with_params(&path_str, WhisperContextParameters::default())
            .map_err(|e| format!("Failed to load whisper model: {}", e))
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))??;

    let mut guard = state.0.lock().await;
    guard.insert(
        session_id.to_string(),
        WhisperSession {
            ctx: Arc::new(ctx),
            history: Vec::new(),
            max_context: context_count,
        },
    );

    log::info!(
        "[{}] whisper: session started (model={}, context={})",
        session_id,
        model,
        context_count
    );
    Ok(())
}

/// Stop and remove a whisper session, freeing model memory.
pub async fn stop_session(state: &WhisperState, session_id: &str) {
    let mut guard = state.0.lock().await;
    guard.remove(session_id);
    log::info!("[{}] whisper: session stopped", session_id);
}

/// Map ISO 639-1 language code to whisper language name.
fn whisper_language(code: &str) -> Option<&str> {
    match code {
        "en" => Some("en"),
        "zh" => Some("zh"),
        "ja" => Some("ja"),
        "ko" => Some("ko"),
        "de" => Some("de"),
        "fr" => Some("fr"),
        "es" => Some("es"),
        "vi" => Some("vi"),
        "th" => Some("th"),
        "id" => Some("id"),
        "ms" => Some("ms"),
        "hi" => Some("hi"),
        "ar" => Some("ar"),
        "pt" => Some("pt"),
        "ru" => Some("ru"),
        "it" => Some("it"),
        "tr" => Some("tr"),
        "auto" => None, // let whisper auto-detect
        _ => None,
    }
}

/// Transcribe audio locally with whisper, then translate via API.
///
/// Events emitted:
/// - `whisper:{sid}:transcript` — original transcription text
/// - `whisper:{sid}:done` — final result with { original, translation }
/// - `whisper:{sid}:error` — error message
pub async fn transcribe_and_translate(
    state: &WhisperState,
    app: &AppHandle,
    session_id: &str,
    audio_base64_wav: &str,
    source_language: &str,
    target_language: &str,
    // Translation API params
    translate_url: &str,
    translate_api_key: &str,
    translate_model: &str,
    translate_prompt: &str,
    context_count: usize,
) -> Result<(), String> {
    // 1. Decode base64 WAV to f32 samples
    let wav_bytes = base64::Engine::decode(
        &base64::engine::general_purpose::STANDARD,
        audio_base64_wav,
    )
    .map_err(|e| format!("Base64 decode error: {}", e))?;

    let cursor = Cursor::new(wav_bytes);
    let reader =
        hound::WavReader::new(cursor).map_err(|e| format!("WAV decode error: {}", e))?;
    let spec = reader.spec();

    let samples_i16: Vec<i16> = reader
        .into_samples::<i16>()
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("WAV sample error: {}", e))?;

    // Convert i16 to f32 [-1.0, 1.0]
    let mut audio_f32: Vec<f32> = samples_i16.iter().map(|&s| s as f32 / 32768.0).collect();

    // Convert stereo to mono if needed
    if spec.channels == 2 {
        let mono: Vec<f32> = audio_f32
            .chunks(2)
            .map(|c| (c[0] + c.get(1).copied().unwrap_or(0.0)) / 2.0)
            .collect();
        audio_f32 = mono;
    }

    // 2. Get the whisper context from session
    let (ctx, history) = {
        let guard = state.0.lock().await;
        match guard.get(session_id) {
            Some(session) => {
                let max = context_count.min(session.max_context);
                let len = session.history.len();
                let skip = if len > max { len - max } else { 0 };
                (
                    Arc::clone(&session.ctx),
                    session.history[skip..].to_vec(),
                )
            }
            None => {
                return Err("Whisper session not found. Call whisper_start first.".to_string());
            }
        }
    };

    // 3. Run whisper transcription in a blocking thread
    let lang = whisper_language(source_language).map(|s| s.to_string());
    let transcript = tokio::task::spawn_blocking(move || -> Result<String, String> {
        let mut state = ctx
            .create_state()
            .map_err(|e| format!("Failed to create whisper state: {}", e))?;

        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });

        // Set language or auto-detect
        if let Some(ref l) = lang {
            params.set_language(Some(l));
        } else {
            params.set_detect_language(true);
        }

        params.set_print_special(false);
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        params.set_single_segment(false);

        state
            .full(params, &audio_f32)
            .map_err(|e| format!("Whisper inference failed: {}", e))?;

        let num_segments = state
            .full_n_segments()
            .map_err(|e| format!("Failed to get segments: {}", e))?;

        let mut text = String::new();
        for i in 0..num_segments {
            if let Ok(seg) = state.full_get_segment_text(i) {
                let trimmed = seg.trim();
                if !trimmed.is_empty() {
                    if !text.is_empty() {
                        text.push(' ');
                    }
                    text.push_str(trimmed);
                }
            }
        }

        Ok(text)
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))??;

    let sid = session_id;

    // If transcript is empty, emit done with empty and return
    if transcript.is_empty() {
        log::info!("[{}] whisper: empty transcript (silence)", sid);
        app.emit(
            &format!("whisper:{}:done", sid),
            serde_json::json!({
                "original": "",
                "translation": ""
            }),
        )
        .ok();
        return Ok(());
    }

    log::info!(
        "[{}] whisper: transcript=\"{}\"",
        sid,
        transcript.chars().take(80).collect::<String>()
    );

    // 4. Emit transcript event (original text available immediately)
    app.emit(
        &format!("whisper:{}:transcript", sid),
        serde_json::json!({ "text": transcript }),
    )
    .ok();

    // 5. Translate via API
    let translation = crate::services::api_client::translate_text(
        translate_url,
        translate_api_key,
        &transcript,
        source_language,
        target_language,
        translate_model,
        &history,
        translate_prompt,
    )
    .await
    .unwrap_or_else(|e| {
        log::error!("[{}] whisper: translation error: {}", sid, e);
        format!("[Translation Error: {}]", e)
    });

    log::info!(
        "[{}] whisper: translation=\"{}\"",
        sid,
        translation.chars().take(80).collect::<String>()
    );

    // 6. Emit done event
    app.emit(
        &format!("whisper:{}:done", sid),
        serde_json::json!({
            "original": transcript,
            "translation": translation
        }),
    )
    .ok();

    // 7. Update history
    {
        let mut guard = state.0.lock().await;
        if let Some(session) = guard.get_mut(sid) {
            session
                .history
                .push((transcript, translation));
            let max_entries = session.max_context;
            if session.history.len() > max_entries {
                let excess = session.history.len() - max_entries;
                session.history.drain(..excess);
            }
        }
    }

    Ok(())
}
