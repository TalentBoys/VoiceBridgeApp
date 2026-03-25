use futures_util::{SinkExt, StreamExt};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;
use tokio_tungstenite::tungstenite::Message;

pub struct RealtimeSession {
    pub state: String,
    tx: Option<futures_util::stream::SplitSink<
        tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
        Message,
    >>,
    _task: Option<tokio::task::JoinHandle<()>>,
}

pub struct RealtimeState(pub Arc<Mutex<Option<RealtimeSession>>>);

impl Clone for RealtimeState {
    fn clone(&self) -> Self {
        Self(Arc::clone(&self.0))
    }
}

impl RealtimeState {
    pub fn cloned(&self) -> Self {
        Self(Arc::clone(&self.0))
    }
}

fn emit_state(app: &AppHandle, state: &str) {
    app.emit("realtime:state-changed", serde_json::json!({ "state": state })).ok();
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
        "auto" => "the spoken language",
        _ => code,
    }
}

pub async fn connect(
    realtime_state: RealtimeState,
    app: AppHandle,
    realtime_url: &str,
    api_key: &str,
    source_language: &str,
    target_language: &str,
    enable_tts: bool,
    tts_voice: &str,
    silence_duration_ms: u32,
    vad_threshold: f32,
    custom_prompt: &str,
) -> Result<bool, String> {
    // Disconnect existing session
    disconnect(realtime_state.clone()).await.ok();

    let url = format!("{}?model=gpt-realtime", realtime_url);

    emit_state(&app, "connecting");

    log::info!("Connecting to: {}", url);

    // Build WebSocket request with optional Authorization header
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;
    let mut request = url.into_client_request()
        .map_err(|e| format!("Failed to build WebSocket request: {}", e))?;
    if !api_key.is_empty() {
        request.headers_mut().insert(
            "Authorization",
            format!("Bearer {}", api_key).parse()
                .map_err(|e: tokio_tungstenite::tungstenite::http::header::InvalidHeaderValue| e.to_string())?,
        );
    }

    let (ws_stream, _) = tokio_tungstenite::connect_async(request)
        .await
        .map_err(|e| format!("WebSocket connection failed: {}", e))?;

    let (mut write, mut read) = ws_stream.split();

    // Send session.update
    let source_name = language_display_name(source_language);
    let target_name = language_display_name(target_language);
    let instructions = if custom_prompt.is_empty() {
        format!(
            "You are a real-time speech translator.\n\
             Your ONLY job is to translate spoken {} into {}.\n\
             Rules:\n\
             - Output ONLY the {} translation, nothing else.\n\
             - Do NOT repeat or echo the original {} speech.\n\
             - Do NOT add explanations, notes, or commentary.\n\
             - Do NOT greet, say goodbye, or initiate any conversation.\n\
             - If there is silence or no clear speech, output NOTHING. Never fill silence with words.\n\
             - Preserve technical terms, acronyms, product names, and proper nouns in their original English form \
               (e.g. API, SDK, Kubernetes, Sprint, CI/CD, SAP, HANA, Pull Request).\n\
             - Be natural, accurate, and concise.",
            source_name, target_name, target_name, source_name
        )
    } else {
        custom_prompt
            .replace("{source}", source_name)
            .replace("{target}", target_name)
    };

    // Build transcription config; pin language when user specified one (not "auto")
    let mut transcription = serde_json::json!({ "model": "whisper-1" });
    if source_language != "auto" {
        transcription["language"] = serde_json::json!(source_language);
    }

    let mut session: serde_json::Value = serde_json::json!({
        "type": "realtime",
        "instructions": instructions,
        "audio": {
            "input": {
                "transcription": transcription,
                "turn_detection": {
                    "type": "server_vad",
                    "threshold": vad_threshold,
                    "silence_duration_ms": silence_duration_ms,
                    "prefix_padding_ms": 300
                }
            }
        }
    });

    if enable_tts {
        session["output_modalities"] = serde_json::json!(["audio"]);
        session["audio"]["output"] = serde_json::json!({
            "voice": tts_voice,
            "format": {
                "type": "audio/pcm",
                "rate": 24000
            }
        });
    } else {
        session["output_modalities"] = serde_json::json!(["text"]);
    }

    let session_update = serde_json::json!({
        "type": "session.update",
        "session": session
    });

    write
        .send(Message::Text(serde_json::to_string(&session_update).unwrap()))
        .await
        .map_err(|e| format!("Failed to send session.update: {}", e))?;

    log::info!("WebSocket connected, session.update sent (TTS: {}): {}", enable_tts, serde_json::to_string(&session_update).unwrap_or_default());

    // Spawn reader task
    let app_clone = app.clone();
    let state_clone = realtime_state.clone();
    let reader_task = tokio::spawn(async move {
        while let Some(msg) = read.next().await {
            match msg {
                Ok(Message::Text(text)) => {
                    if let Ok(event) = serde_json::from_str::<serde_json::Value>(&text) {
                        // Update stored session state when session.created is received
                        if event.get("type").and_then(|v| v.as_str()) == Some("session.created") {
                            let mut guard = state_clone.0.lock().await;
                            if let Some(ref mut session) = *guard {
                                session.state = "connected".to_string();
                            }
                        }
                        route_event(&app_clone, &event);
                    }
                }
                Ok(Message::Close(_)) => {
                    log::info!("WebSocket closed by server");
                    emit_state(&app_clone, "disconnected");
                    break;
                }
                Err(e) => {
                    log::error!("WebSocket read error: {}", e);
                    emit_state(&app_clone, "disconnected");
                    break;
                }
                _ => {}
            }
        }
        // Clean up session
        let mut guard = state_clone.0.lock().await;
        *guard = None;
    });

    let mut guard = realtime_state.0.lock().await;
    *guard = Some(RealtimeSession {
        state: "connecting".to_string(),
        tx: Some(write),
        _task: Some(reader_task),
    });

    Ok(true)
}

pub async fn disconnect(realtime_state: RealtimeState) -> Result<bool, String> {
    let mut guard = realtime_state.0.lock().await;
    if let Some(mut session) = guard.take() {
        if let Some(mut tx) = session.tx.take() {
            tx.close().await.ok();
        }
        if let Some(task) = session._task.take() {
            task.abort();
        }
        log::info!("Realtime session disconnected");
    }
    Ok(true)
}

use super::audio_recorder::AudioRecorderState;

pub async fn send_audio_chunk(
    realtime_state: RealtimeState,
    audio_recorder: &AudioRecorderState,
    base64_audio: &str,
) -> Result<(), String> {
    // Fire-and-forget: record audio before WebSocket send
    audio_recorder.write_chunk(base64_audio);

    let mut guard = realtime_state.0.lock().await;
    if let Some(ref mut session) = *guard {
        if session.state == "connected" {
            if let Some(ref mut tx) = session.tx {
                let event = serde_json::json!({
                    "type": "input_audio_buffer.append",
                    "audio": base64_audio
                });
                tx.send(Message::Text(serde_json::to_string(&event).unwrap()))
                    .await
                    .map_err(|e| format!("Failed to send audio chunk: {}", e))?;
            }
        }
    }
    Ok(())
}

fn route_event(app: &AppHandle, event: &serde_json::Value) {
    let event_type = event.get("type").and_then(|v| v.as_str()).unwrap_or("");

    match event_type {
        "session.created" => {
            log::info!("Session created – now ready");
            emit_state(app, "connected");
        }
        "session.updated" => {
            log::info!("Session updated");
        }

        // Transcription
        "conversation.item.input_audio_transcription.completed" => {
            let transcript = event.get("transcript").and_then(|v| v.as_str()).unwrap_or("").trim();
            log::info!("Original transcript: \"{}\"", transcript);
            app.emit("realtime:original-transcript", serde_json::json!({
                "text": transcript,
                "itemId": event.get("item_id").and_then(|v| v.as_str()).unwrap_or("")
            })).ok();
        }

        // Translation deltas
        "response.text.delta" | "response.output_text.delta" |
        "response.audio_transcript.delta" | "response.output_audio_transcript.delta" => {
            let delta = event.get("delta").and_then(|v| v.as_str()).unwrap_or("");
            app.emit("realtime:translation-delta", serde_json::json!({
                "text": delta,
                "responseId": event.get("response_id").and_then(|v| v.as_str()).unwrap_or("")
            })).ok();
        }

        // Translation done
        "response.text.done" | "response.output_text.done" |
        "response.audio_transcript.done" | "response.output_audio_transcript.done" => {
            let text = event.get("transcript")
                .or_else(|| event.get("text"))
                .and_then(|v| v.as_str())
                .unwrap_or("").trim();
            log::info!("Translation done: \"{}\"", text);
            app.emit("realtime:translation-done", serde_json::json!({
                "text": text,
                "responseId": event.get("response_id").and_then(|v| v.as_str()).unwrap_or("")
            })).ok();
        }

        // TTS audio
        "response.audio.delta" | "response.output_audio.delta" => {
            let audio = event.get("delta").and_then(|v| v.as_str()).unwrap_or("");
            app.emit("realtime:audio-delta", serde_json::json!({ "audio": audio })).ok();
        }

        "response.audio.done" | "response.output_audio.done" => {
            app.emit("realtime:audio-done", serde_json::json!({})).ok();
        }

        "response.done" => {
            app.emit("realtime:response-done", event).ok();
        }

        // Error
        "error" => {
            let error = event.get("error").unwrap_or(event);
            log::error!("Realtime API error: {:?}", error);
            app.emit("realtime:error", error).ok();
        }

        // Silently ignored
        "input_audio_buffer.speech_started" |
        "input_audio_buffer.speech_stopped" |
        "input_audio_buffer.committed" |
        "conversation.item.added" |
        "conversation.item.done" |
        "response.created" |
        "response.output_item.added" |
        "response.output_item.done" |
        "response.content_part.added" |
        "response.content_part.done" => {}

        _ => {
            log::debug!("Unhandled event: {}", event_type);
        }
    }
}
