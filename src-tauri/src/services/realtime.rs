use futures_util::{SinkExt, StreamExt};
use std::collections::HashMap;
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
    audio_chunk_count: u64,
}

/// Holds multiple named sessions (e.g. "meeting", "interpretation").
pub struct RealtimeState(pub Arc<Mutex<HashMap<String, RealtimeSession>>>);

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

fn emit_state(app: &AppHandle, session_id: &str, state: &str) {
    let event_name = format!("realtime:{}:state-changed", session_id);
    app.emit(&event_name, serde_json::json!({ "state": state })).ok();
}

/// Emit a debug log message to the frontend
fn emit_debug(app: &AppHandle, msg: &str) {
    app.emit("debug-log", serde_json::json!({ "msg": msg })).ok();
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
    session_id: &str,
    realtime_url: &str,
    api_key: &str,
    source_language: &str,
    target_language: &str,
    _tts_voice: &str,
    silence_duration_ms: u32,
    vad_threshold: f32,
    custom_prompt: &str,
) -> Result<bool, String> {
    // Disconnect existing session with this ID
    disconnect(realtime_state.clone(), session_id).await.ok();

    let url = format!("{}?model=gpt-realtime", realtime_url);

    emit_state(&app, session_id, "connecting");

    log::info!("[{}] Connecting to: {}", session_id, url);
    emit_debug(&app, &format!("[{}] Connecting to WS...", session_id));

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
             - You are NOT a chatbot. NEVER answer questions, NEVER introduce yourself, NEVER say who made you.\n\
             - Even if the speaker talks to you directly or asks you questions, just translate their words.\n\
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

    // Nested format per OpenAI Realtime API GA spec.
    // turn_detection goes ONLY under audio.input (the proxy rejects it at session level).
    let mut session: serde_json::Value = serde_json::json!({
        "type": "realtime",
        "model": "gpt-realtime",
        "instructions": instructions,
        "audio": {
            "input": {
                "format": {
                    "type": "audio/pcm",
                    "rate": 24000
                },
                "transcription": transcription,
                "turn_detection": {
                    "type": "server_vad",
                    "threshold": vad_threshold,
                    "silence_duration_ms": silence_duration_ms,
                    "prefix_padding_ms": 300,
                    "create_response": true
                }
            }
        }
    });

    // GPT Realtime is used for transcription/translation only — never produce audio.
    // TTS is handled separately via api.tts.synthesize.
    session["output_modalities"] = serde_json::json!(["text"]);

    let session_update = serde_json::json!({
        "type": "session.update",
        "session": session
    });

    write
        .send(Message::Text(serde_json::to_string(&session_update).unwrap()))
        .await
        .map_err(|e| format!("Failed to send session.update: {}", e))?;

    log::info!("[{}] WebSocket connected, session.update sent (TTS: disabled):\n{}", session_id, serde_json::to_string_pretty(&session_update).unwrap_or_default());
    emit_debug(&app, &format!("[{}] WS connected, session.update sent (TTS=disabled)", session_id));

    // Insert session into state BEFORE spawning the reader task.
    // This prevents a race where the server's session.created arrives
    // before the session is in the HashMap, causing state to stay "connecting"
    // and blocking all audio from being forwarded to the WebSocket.
    let sid = session_id.to_string();
    {
        let mut guard = realtime_state.0.lock().await;
        guard.insert(sid.clone(), RealtimeSession {
            state: "connecting".to_string(),
            tx: Some(write),
            _task: None,
            audio_chunk_count: 0,
        });
    }

    // Spawn reader task
    let app_clone = app.clone();
    let state_clone = realtime_state.clone();
    let sid_reader = sid.clone();
    let reader_task = tokio::spawn(async move {
        while let Some(msg) = read.next().await {
            match msg {
                Ok(Message::Text(text)) => {
                    if let Ok(event) = serde_json::from_str::<serde_json::Value>(&text) {
                        // Update stored session state when session.created is received
                        if event.get("type").and_then(|v| v.as_str()) == Some("session.created") {
                            let mut guard = state_clone.0.lock().await;
                            if let Some(ref mut session) = guard.get_mut(&sid_reader) {
                                session.state = "connected".to_string();
                            }
                        }
                        route_event(&app_clone, &sid_reader, &event);
                    }
                }
                Ok(Message::Close(_)) => {
                    log::info!("[{}] WebSocket closed by server", sid_reader);
                    emit_state(&app_clone, &sid_reader, "disconnected");
                    break;
                }
                Err(e) => {
                    log::error!("[{}] WebSocket read error: {}", sid_reader, e);
                    emit_state(&app_clone, &sid_reader, "disconnected");
                    break;
                }
                _ => {}
            }
        }
        // Clean up session
        let mut guard = state_clone.0.lock().await;
        guard.remove(&sid_reader);
    });

    // Store the reader task handle
    {
        let mut guard = realtime_state.0.lock().await;
        if let Some(session) = guard.get_mut(&sid) {
            session._task = Some(reader_task);
        }
    }

    Ok(true)
}

pub async fn disconnect(realtime_state: RealtimeState, session_id: &str) -> Result<bool, String> {
    let mut guard = realtime_state.0.lock().await;
    if let Some(mut session) = guard.remove(session_id) {
        if let Some(mut tx) = session.tx.take() {
            tx.close().await.ok();
        }
        if let Some(task) = session._task.take() {
            task.abort();
        }
        log::info!("[{}] Realtime session disconnected", session_id);
    }
    Ok(true)
}

pub async fn get_state(realtime_state: &RealtimeState, session_id: &str) -> String {
    let guard = realtime_state.0.lock().await;
    match guard.get(session_id) {
        Some(session) => session.state.clone(),
        None => "disconnected".to_string(),
    }
}

use super::audio_recorder::AudioRecorderState;

pub async fn send_audio_chunk(
    realtime_state: RealtimeState,
    session_id: &str,
    audio_recorder: &AudioRecorderState,
    base64_audio: &str,
) -> Result<(), String> {
    // Mix with secondary mic if active for this session
    let mixed_audio = super::audio_mixer::mix_with_secondary(session_id, base64_audio);

    // Record the mixed audio
    audio_recorder.write_chunk(session_id, &mixed_audio);

    let mut guard = realtime_state.0.lock().await;
    if let Some(ref mut session) = guard.get_mut(session_id) {
        if session.state == "connected" {
            if let Some(ref mut tx) = session.tx {
                session.audio_chunk_count += 1;
                if session.audio_chunk_count <= 3 || session.audio_chunk_count % 100 == 0 {
                    log::info!("[{}] send_audio_chunk #{} (len={})", session_id, session.audio_chunk_count, mixed_audio.len());
                }
                let event = serde_json::json!({
                    "type": "input_audio_buffer.append",
                    "audio": mixed_audio
                });
                tx.send(Message::Text(serde_json::to_string(&event).unwrap()))
                    .await
                    .map_err(|e| format!("Failed to send audio chunk: {}", e))?;
            } else {
                log::warn!("[{}] send_audio_chunk: session found but tx is None", session_id);
            }
        } else {
            log::debug!("[{}] send_audio_chunk: dropped (state={})", session_id, session.state);
        }
    } else {
        log::debug!("[{}] send_audio_chunk: dropped (no session in map)", session_id);
    }
    Ok(())
}

fn route_event(app: &AppHandle, session_id: &str, event: &serde_json::Value) {
    let event_type = event.get("type").and_then(|v| v.as_str()).unwrap_or("");

    // Log all incoming events for debugging
    log::info!("[{}] << event: {}", session_id, event_type);

    match event_type {
        "session.created" => {
            log::info!("[{}] session.created: {}", session_id, serde_json::to_string_pretty(event).unwrap_or_default());
            emit_debug(app, &format!("[{}] session.created → connected", session_id));
            emit_state(app, session_id, "connected");
        }
        "session.updated" => {
            log::info!("[{}] Session updated: {}", session_id, serde_json::to_string_pretty(event).unwrap_or_default());
            emit_debug(app, &format!("[{}] session.updated OK", session_id));
        }

        // Transcription
        "conversation.item.input_audio_transcription.completed" => {
            let transcript = event.get("transcript").and_then(|v| v.as_str()).unwrap_or("").trim();
            log::info!("[{}] Original transcript: \"{}\"", session_id, transcript);
            emit_debug(app, &format!("[{}] RUST transcript: \"{}\"", session_id, transcript.chars().take(80).collect::<String>()));
            app.emit(&format!("realtime:{}:original-transcript", session_id), serde_json::json!({
                "text": transcript,
                "itemId": event.get("item_id").and_then(|v| v.as_str()).unwrap_or("")
            })).ok();
        }

        // Translation deltas
        "response.text.delta" | "response.output_text.delta" |
        "response.audio_transcript.delta" | "response.output_audio_transcript.delta" => {
            let delta = event.get("delta").and_then(|v| v.as_str()).unwrap_or("");
            app.emit(&format!("realtime:{}:translation-delta", session_id), serde_json::json!({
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
            log::info!("[{}] Translation done: \"{}\"", session_id, text);
            emit_debug(app, &format!("[{}] RUST translation done: \"{}\"", session_id, text.chars().take(80).collect::<String>()));
            app.emit(&format!("realtime:{}:translation-done", session_id), serde_json::json!({
                "text": text,
                "responseId": event.get("response_id").and_then(|v| v.as_str()).unwrap_or("")
            })).ok();
        }

        // TTS audio
        "response.audio.delta" | "response.output_audio.delta" => {
            let audio = event.get("delta").and_then(|v| v.as_str()).unwrap_or("");
            app.emit(&format!("realtime:{}:audio-delta", session_id), serde_json::json!({ "audio": audio })).ok();
        }

        "response.audio.done" | "response.output_audio.done" => {
            app.emit(&format!("realtime:{}:audio-done", session_id), serde_json::json!({})).ok();
        }

        "response.done" => {
            app.emit(&format!("realtime:{}:response-done", session_id), event).ok();
        }

        // Error
        "error" => {
            let error = event.get("error").unwrap_or(event);
            log::error!("[{}] Realtime API error: {}", session_id, serde_json::to_string(error).unwrap_or_default());
            emit_debug(app, &format!("[{}] ERROR: {}", session_id, serde_json::to_string(error).unwrap_or_default()));
            app.emit(&format!("realtime:{}:error", session_id), error).ok();
        }

        // VAD events — useful for debugging
        "input_audio_buffer.speech_started" => {
            emit_debug(app, &format!("[{}] speech_started", session_id));
        }
        "input_audio_buffer.speech_stopped" => {
            emit_debug(app, &format!("[{}] speech_stopped", session_id));
        }
        "input_audio_buffer.committed" => {
            emit_debug(app, &format!("[{}] audio committed", session_id));
        }

        // Silently ignored
        "conversation.item.added" |
        "conversation.item.done" |
        "response.created" |
        "response.output_item.added" |
        "response.output_item.done" |
        "response.content_part.added" |
        "response.content_part.done" => {}

        _ => {
            log::debug!("[{}] Unhandled event: {}", session_id, event_type);
        }
    }
}
