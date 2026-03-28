use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::Emitter;

use super::audio_recorder::AudioRecorderState;
use super::realtime::{send_audio_chunk, RealtimeState};

/// cpal::Stream is NOT Send — wrap it so we can store in a static.
#[allow(dead_code)]
struct StreamHolder(cpal::Stream);
unsafe impl Send for StreamHolder {}

/// Holds the running cpal input stream and a stop flag.
struct CaptureInner {
    _stream: StreamHolder,
    running: Arc<AtomicBool>,
    muted: Arc<AtomicBool>,
}

/// Multiple named captures keyed by session ID (e.g. "meeting", "interpretation").
static CAPTURES: std::sync::LazyLock<std::sync::Mutex<HashMap<String, CaptureInner>>> =
    std::sync::LazyLock::new(|| std::sync::Mutex::new(HashMap::new()));

/// Target sample rate expected by the Realtime API (24 kHz mono PCM16).
const TARGET_SAMPLE_RATE: u32 = 24000;

/// Number of PCM16 samples to accumulate before sending (~43 ms at 24 kHz).
const CHUNK_SAMPLES: usize = 1024;

/// Start capturing audio from a cpal input device and forward PCM chunks to the
/// WebSocket via `send_audio_chunk`.  The device is looked up by name.
/// A tokio runtime handle is required to call async send from the cpal callback thread.
/// An AppHandle is needed to emit audio level events to the frontend.
pub fn start(
    session_id: &str,
    device_name: &str,
    realtime_state: RealtimeState,
    audio_recorder: &AudioRecorderState,
    rt_handle: tokio::runtime::Handle,
    app: tauri::AppHandle,
    noise_gate_threshold: f32,
) -> Result<(), String> {
    // Stop any existing capture for this session first
    stop(session_id);

    let host = cpal::default_host();
    let device = host
        .input_devices()
        .map_err(|e| format!("Failed to list input devices: {}", e))?
        .find(|d| d.name().unwrap_or_default() == device_name)
        .ok_or_else(|| format!("Input device not found: {}", device_name))?;

    let config = device
        .default_input_config()
        .map_err(|e| format!("No input config for {}: {}", device_name, e))?;

    let device_rate = config.sample_rate().0;
    let channels = config.channels() as usize;

    log::info!(
        "[{}] audio_input: starting capture on '{}' (rate={}, ch={})",
        session_id,
        device_name,
        device_rate,
        channels
    );

    let running = Arc::new(AtomicBool::new(true));
    let running_clone = running.clone();
    let muted = Arc::new(AtomicBool::new(false));
    let muted_clone = muted.clone();

    // Accumulator for resampled mono samples
    let mut accum: Vec<i16> = Vec::with_capacity(CHUNK_SAMPLES * 2);
    let resample_ratio = TARGET_SAMPLE_RATE as f64 / device_rate as f64;

    // Fractional resampler state
    let mut resample_pos: f64 = 0.0;

    // Clone recorder for the cpal closure (Arc-based, cheap clone)
    let recorder_clone = audio_recorder.clone();

    // Session ID for event naming and audio routing
    let sid = session_id.to_string();
    let level_event_name = format!("native-capture:{}:audio-level", session_id);

    let stream = device
        .build_input_stream(
            &config.into(),
            move |data: &[f32], _: &cpal::InputCallbackInfo| {
                if !running_clone.load(Ordering::Relaxed) {
                    return;
                }
                // Skip sending audio when muted (pause), but keep stream alive
                if muted_clone.load(Ordering::Relaxed) {
                    return;
                }

                // Down-mix to mono and resample to TARGET_SAMPLE_RATE
                let frame_count = data.len() / channels;
                for i in 0..frame_count {
                    // Mono mix
                    let mut sum = 0.0f32;
                    for ch in 0..channels {
                        sum += data[i * channels + ch];
                    }
                    let mono = sum / channels as f32;

                    resample_pos += resample_ratio;
                    while resample_pos >= 1.0 {
                        resample_pos -= 1.0;
                        // Float32 → Int16
                        let clamped = mono.max(-1.0).min(1.0);
                        let sample = if clamped < 0.0 {
                            (clamped * 32768.0) as i16
                        } else {
                            (clamped * 32767.0) as i16
                        };
                        accum.push(sample);

                        if accum.len() >= CHUNK_SAMPLES {
                            // Calculate RMS audio level from accumulated samples
                            let rms = {
                                let sum: f64 = accum.iter().map(|&s| {
                                    let f = s as f64 / 32768.0;
                                    f * f
                                }).sum();
                                (sum / accum.len() as f64).sqrt() as f32
                            };
                            // Noise gate: report zero level to UI when below threshold
                            let display_level = if rms < noise_gate_threshold { 0.0 } else { rms };
                            app.emit(&level_event_name,
                                serde_json::json!({ "level": display_level })).ok();

                            // Always send audio (including silence) so server VAD
                            // can detect speech boundaries and recorder captures gaps
                            let bytes: Vec<u8> = accum
                                .iter()
                                .flat_map(|s| s.to_le_bytes())
                                .collect();
                            use base64::Engine;
                            let b64 =
                                base64::engine::general_purpose::STANDARD.encode(&bytes);

                            let rs = realtime_state.cloned();
                            let rec = recorder_clone.clone();
                            let session_id_clone = sid.clone();
                            rt_handle.spawn(async move {
                                if let Err(e) = send_audio_chunk(rs, &session_id_clone, &rec, &b64).await {
                                    log::error!("audio_input send error: {}", e);
                                }
                            });

                            accum.clear();
                        }
                    }
                }
            },
            |err| log::error!("audio_input stream error: {}", err),
            None,
        )
        .map_err(|e| format!("Failed to build input stream: {}", e))?;

    stream
        .play()
        .map_err(|e| format!("Failed to start input stream: {}", e))?;

    let mut guard = CAPTURES.lock().map_err(|e| e.to_string())?;
    guard.insert(session_id.to_string(), CaptureInner {
        _stream: StreamHolder(stream),
        running,
        muted,
    });

    log::info!("[{}] audio_input: capture running on '{}'", session_id, device_name);
    Ok(())
}

/// Stop the native audio capture for a specific session.
pub fn stop(session_id: &str) {
    if let Ok(mut guard) = CAPTURES.lock() {
        if let Some(inner) = guard.remove(session_id) {
            inner.running.store(false, Ordering::Relaxed);
            // Stream is dropped here, which stops cpal playback
            log::info!("[{}] audio_input: capture stopped", session_id);
        }
    }
}

/// Mute/unmute native capture for a specific session (stream stays alive, just stops sending).
pub fn set_muted(session_id: &str, muted: bool) {
    if let Ok(guard) = CAPTURES.lock() {
        if let Some(ref inner) = guard.get(session_id) {
            inner.muted.store(muted, Ordering::Relaxed);
            log::info!("[{}] audio_input: muted={}", session_id, muted);
        }
    }
}

/// Returns true if native capture is currently active for a specific session.
pub fn is_active(session_id: &str) -> bool {
    CAPTURES
        .lock()
        .map(|g| g.contains_key(session_id))
        .unwrap_or(false)
}

// ─── VAD-mode native capture ───
// Instead of routing audio to the WebSocket, emits PCM chunks as Tauri events
// so the frontend can feed them into @ricky0123/vad-web via a synthetic MediaStream.

/// Separate capture map for VAD sessions (independent of WebSocket captures).
static VAD_CAPTURES: std::sync::LazyLock<std::sync::Mutex<HashMap<String, CaptureInner>>> =
    std::sync::LazyLock::new(|| std::sync::Mutex::new(HashMap::new()));

/// Target sample rate for VAD (16 kHz, matching Silero VAD expectation).
const VAD_TARGET_SAMPLE_RATE: u32 = 16000;

/// Number of PCM16 samples per VAD chunk (~64ms at 16kHz).
const VAD_CHUNK_SAMPLES: usize = 1024;

/// Start capturing audio from a cpal input device and emit PCM16 chunks as Tauri
/// events for the frontend VAD pipeline.  Resamples to 16kHz mono PCM16.
pub fn start_for_vad(
    session_id: &str,
    device_name: &str,
    app: tauri::AppHandle,
    noise_gate_threshold: f32,
) -> Result<(), String> {
    // Stop any existing VAD capture for this session
    stop_vad(session_id);

    let host = cpal::default_host();
    let device = host
        .input_devices()
        .map_err(|e| format!("Failed to list input devices: {}", e))?
        .find(|d| d.name().unwrap_or_default() == device_name)
        .ok_or_else(|| format!("Input device not found: {}", device_name))?;

    let config = device
        .default_input_config()
        .map_err(|e| format!("No input config for {}: {}", device_name, e))?;

    let device_rate = config.sample_rate().0;
    let channels = config.channels() as usize;

    log::info!(
        "[{}] audio_input(vad): starting capture on '{}' (rate={}, ch={}, target={}Hz)",
        session_id, device_name, device_rate, channels, VAD_TARGET_SAMPLE_RATE
    );

    let running = Arc::new(AtomicBool::new(true));
    let running_clone = running.clone();
    let muted = Arc::new(AtomicBool::new(false));
    let muted_clone = muted.clone();

    let mut accum: Vec<i16> = Vec::with_capacity(VAD_CHUNK_SAMPLES * 2);
    let resample_ratio = VAD_TARGET_SAMPLE_RATE as f64 / device_rate as f64;
    let mut resample_pos: f64 = 0.0;

    let sid = session_id.to_string();
    let chunk_event_name = format!("vad-native:{}:audio-chunk", session_id);
    let level_event_name = format!("vad-native:{}:audio-level", session_id);

    let stream = device
        .build_input_stream(
            &config.into(),
            move |data: &[f32], _: &cpal::InputCallbackInfo| {
                if !running_clone.load(Ordering::Relaxed) {
                    return;
                }
                if muted_clone.load(Ordering::Relaxed) {
                    return;
                }

                let frame_count = data.len() / channels;
                for i in 0..frame_count {
                    let mut sum = 0.0f32;
                    for ch in 0..channels {
                        sum += data[i * channels + ch];
                    }
                    let mono = sum / channels as f32;

                    resample_pos += resample_ratio;
                    while resample_pos >= 1.0 {
                        resample_pos -= 1.0;
                        let clamped = mono.max(-1.0).min(1.0);
                        let sample = if clamped < 0.0 {
                            (clamped * 32768.0) as i16
                        } else {
                            (clamped * 32767.0) as i16
                        };
                        accum.push(sample);

                        if accum.len() >= VAD_CHUNK_SAMPLES {
                            // Calculate RMS audio level
                            let rms = {
                                let sum: f64 = accum.iter().map(|&s| {
                                    let f = s as f64 / 32768.0;
                                    f * f
                                }).sum();
                                (sum / accum.len() as f64).sqrt() as f32
                            };
                            let display_level = if rms < noise_gate_threshold { 0.0 } else { rms };
                            app.emit(&level_event_name,
                                serde_json::json!({ "level": display_level })).ok();

                            // Encode as base64 PCM16 LE and emit to frontend
                            let bytes: Vec<u8> = accum
                                .iter()
                                .flat_map(|s| s.to_le_bytes())
                                .collect();
                            use base64::Engine;
                            let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);

                            app.emit(&chunk_event_name, serde_json::json!({ "audio": b64 })).ok();

                            accum.clear();
                        }
                    }
                }
            },
            |err| log::error!("audio_input(vad) stream error: {}", err),
            None,
        )
        .map_err(|e| format!("Failed to build VAD input stream: {}", e))?;

    stream
        .play()
        .map_err(|e| format!("Failed to start VAD input stream: {}", e))?;

    let mut guard = VAD_CAPTURES.lock().map_err(|e| e.to_string())?;
    guard.insert(sid.clone(), CaptureInner {
        _stream: StreamHolder(stream),
        running,
        muted,
    });

    log::info!("[{}] audio_input(vad): capture running on '{}'", session_id, device_name);
    Ok(())
}

/// Stop the native VAD capture for a specific session.
pub fn stop_vad(session_id: &str) {
    if let Ok(mut guard) = VAD_CAPTURES.lock() {
        if let Some(inner) = guard.remove(session_id) {
            inner.running.store(false, Ordering::Relaxed);
            log::info!("[{}] audio_input(vad): capture stopped", session_id);
        }
    }
}
