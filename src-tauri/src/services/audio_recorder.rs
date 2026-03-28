use std::collections::HashMap;
use std::fs::{self, File};
use std::io::BufWriter;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// Internal state for an active recording session.
struct RecordingInner {
    writer: hound::WavWriter<BufWriter<File>>,
    file_path: PathBuf,
    buffer: Vec<i16>,
}

/// Flush threshold: ~430 ms of PCM16 mono at 24 kHz.
const FLUSH_THRESHOLD: usize = 10240;

/// Thread-safe audio recorder that writes PCM16 mono 24 kHz WAV files.
///
/// Supports multiple concurrent recordings keyed by session ID (e.g. "meeting",
/// "interpretation"). Each session has its own WAV file and pause state.
///
/// The hot path (`write_chunk`) uses `std::sync::Mutex` (not tokio) because it
/// is called from synchronous cpal callbacks and must never block an async runtime.
/// All errors are logged, never propagated — a failed recording must never block
/// the real-time audio pipeline.
pub struct AudioRecorderState {
    inner: Arc<Mutex<HashMap<String, RecordingInner>>>,
    paused: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl Clone for AudioRecorderState {
    fn clone(&self) -> Self {
        Self {
            inner: Arc::clone(&self.inner),
            paused: Arc::clone(&self.paused),
        }
    }
}

impl AudioRecorderState {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(HashMap::new())),
            paused: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Start recording for `session_id` to `{save_dir}/{file_name}.wav`.
    /// `file_name` is sanitized to remove characters unsafe for the filesystem.
    /// If a recording is already active for this session, stops it first.
    pub fn start_recording(&self, session_id: &str, file_name: &str, save_dir: &str, sample_rate: u32) -> Option<PathBuf> {
        // Stop any existing recording for this session
        let prev = self.stop_recording(session_id);

        let dir = PathBuf::from(save_dir);
        if let Err(e) = fs::create_dir_all(&dir) {
            log::error!("audio_recorder[{}]: failed to create directory {:?}: {}", session_id, dir, e);
            return prev;
        }

        // Sanitize file name: replace characters invalid in file paths
        let safe_name: String = file_name
            .chars()
            .map(|c| match c {
                '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
                _ => c,
            })
            .collect();
        let file_path = dir.join(format!("{}.wav", safe_name));
        let spec = hound::WavSpec {
            channels: 1,
            sample_rate,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };

        let file = match File::create(&file_path) {
            Ok(f) => f,
            Err(e) => {
                log::error!("audio_recorder[{}]: failed to create file {:?}: {}", session_id, file_path, e);
                return prev;
            }
        };

        let writer = match hound::WavWriter::new(BufWriter::new(file), spec) {
            Ok(w) => w,
            Err(e) => {
                log::error!("audio_recorder[{}]: failed to create WavWriter: {}", session_id, e);
                return prev;
            }
        };

        // Create per-session pause flag
        let pause_flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut paused_map) = self.paused.lock() {
            paused_map.insert(session_id.to_string(), pause_flag);
        }

        let mut guard = self.inner.lock().unwrap();
        guard.insert(session_id.to_string(), RecordingInner {
            writer,
            file_path: file_path.clone(),
            buffer: Vec::with_capacity(FLUSH_THRESHOLD * 2),
        });

        log::info!("audio_recorder[{}]: started recording to {:?}", session_id, file_path);
        prev
    }

    /// Fire-and-forget: decode base64 audio to PCM16 samples and buffer them.
    /// Flushes to disk when buffer reaches threshold.
    /// No-op if no recording is active for the given session_id.
    pub fn write_chunk(&self, session_id: &str, base64_audio: &str) {
        // Lock-free pause check
        if let Ok(paused_map) = self.paused.lock() {
            if let Some(flag) = paused_map.get(session_id) {
                if flag.load(Ordering::Relaxed) {
                    return;
                }
            }
        }

        let Ok(mut guard) = self.inner.lock() else {
            return;
        };
        let Some(rec) = guard.get_mut(session_id) else {
            return;
        };

        // Decode base64 to raw bytes
        use base64::Engine;
        let bytes = match base64::engine::general_purpose::STANDARD.decode(base64_audio) {
            Ok(b) => b,
            Err(e) => {
                log::warn!("audio_recorder[{}]: base64 decode error: {}", session_id, e);
                return;
            }
        };

        // Convert LE bytes to i16 samples
        for chunk in bytes.chunks_exact(2) {
            let sample = i16::from_le_bytes([chunk[0], chunk[1]]);
            rec.buffer.push(sample);
        }

        // Flush when buffer is large enough
        if rec.buffer.len() >= FLUSH_THRESHOLD {
            for &sample in &rec.buffer {
                if let Err(e) = rec.writer.write_sample(sample) {
                    log::error!("audio_recorder[{}]: write_sample error: {}", session_id, e);
                    break;
                }
            }
            rec.buffer.clear();
        }
    }

    /// Stop recording for a specific session: flush remaining samples, finalize
    /// WAV header, return file path. No-op if no recording is active for the session.
    pub fn stop_recording(&self, session_id: &str) -> Option<PathBuf> {
        let mut guard = self.inner.lock().unwrap();
        let rec = guard.remove(session_id)?;

        // Clean up pause flag
        if let Ok(mut paused_map) = self.paused.lock() {
            paused_map.remove(session_id);
        }

        let RecordingInner { mut writer, file_path, buffer } = rec;

        // Flush remaining buffered samples
        for &sample in &buffer {
            if let Err(e) = writer.write_sample(sample) {
                log::error!("audio_recorder[{}]: final flush write_sample error: {}", session_id, e);
                break;
            }
        }

        // Finalize writes the WAV header with correct data length
        if let Err(e) = writer.finalize() {
            log::error!("audio_recorder[{}]: finalize error: {}", session_id, e);
        }

        log::info!("audio_recorder[{}]: stopped recording, saved to {:?}", session_id, file_path);
        Some(file_path)
    }

    /// Toggle pause state for a specific session (lock-free after lookup).
    /// Pausing skips writing without stopping the recording.
    pub fn set_paused(&self, session_id: &str, paused: bool) {
        if let Ok(paused_map) = self.paused.lock() {
            if let Some(flag) = paused_map.get(session_id) {
                flag.store(paused, Ordering::Relaxed);
            }
        }
        log::info!("audio_recorder[{}]: paused={}", session_id, paused);
    }
}
