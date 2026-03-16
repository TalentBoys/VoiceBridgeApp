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
/// The hot path (`write_chunk`) uses `std::sync::Mutex` (not tokio) because it
/// is called from synchronous cpal callbacks and must never block an async runtime.
/// All errors are logged, never propagated — a failed recording must never block
/// the real-time audio pipeline.
pub struct AudioRecorderState {
    inner: Arc<Mutex<Option<RecordingInner>>>,
    paused: Arc<AtomicBool>,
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
            inner: Arc::new(Mutex::new(None)),
            paused: Arc::new(AtomicBool::new(false)),
        }
    }

    /// Start recording to `{save_dir}/{file_name}.wav`.
    /// `file_name` is sanitized to remove characters unsafe for the filesystem.
    /// If a recording is already active, stops it first.
    pub fn start_recording(&self, file_name: &str, save_dir: &str) -> Option<PathBuf> {
        // Stop any existing recording
        let prev = self.stop_recording();

        let dir = PathBuf::from(save_dir);
        if let Err(e) = fs::create_dir_all(&dir) {
            log::error!("audio_recorder: failed to create directory {:?}: {}", dir, e);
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
            sample_rate: 24000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };

        let file = match File::create(&file_path) {
            Ok(f) => f,
            Err(e) => {
                log::error!("audio_recorder: failed to create file {:?}: {}", file_path, e);
                return prev;
            }
        };

        let writer = match hound::WavWriter::new(BufWriter::new(file), spec) {
            Ok(w) => w,
            Err(e) => {
                log::error!("audio_recorder: failed to create WavWriter: {}", e);
                return prev;
            }
        };

        self.paused.store(false, Ordering::Relaxed);

        let mut guard = self.inner.lock().unwrap();
        *guard = Some(RecordingInner {
            writer,
            file_path: file_path.clone(),
            buffer: Vec::with_capacity(FLUSH_THRESHOLD * 2),
        });

        log::info!("audio_recorder: started recording to {:?}", file_path);
        prev
    }

    /// Fire-and-forget: decode base64 audio to PCM16 samples and buffer them.
    /// Flushes to disk when buffer reaches threshold.
    pub fn write_chunk(&self, base64_audio: &str) {
        // Lock-free pause check
        if self.paused.load(Ordering::Relaxed) {
            return;
        }

        let Ok(mut guard) = self.inner.lock() else {
            return;
        };
        let Some(ref mut rec) = *guard else {
            return;
        };

        // Decode base64 to raw bytes
        use base64::Engine;
        let bytes = match base64::engine::general_purpose::STANDARD.decode(base64_audio) {
            Ok(b) => b,
            Err(e) => {
                log::warn!("audio_recorder: base64 decode error: {}", e);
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
                    log::error!("audio_recorder: write_sample error: {}", e);
                    break;
                }
            }
            rec.buffer.clear();
        }
    }

    /// Stop recording: flush remaining samples, finalize WAV header, return file path.
    pub fn stop_recording(&self) -> Option<PathBuf> {
        let mut guard = self.inner.lock().unwrap();
        let rec = guard.take()?;

        let RecordingInner { mut writer, file_path, buffer } = rec;

        // Flush remaining buffered samples
        for &sample in &buffer {
            if let Err(e) = writer.write_sample(sample) {
                log::error!("audio_recorder: final flush write_sample error: {}", e);
                break;
            }
        }

        // Finalize writes the WAV header with correct data length
        if let Err(e) = writer.finalize() {
            log::error!("audio_recorder: finalize error: {}", e);
        }

        log::info!("audio_recorder: stopped recording, saved to {:?}", file_path);
        Some(file_path)
    }

    /// Toggle pause state (lock-free). Pausing skips writing without stopping the recording.
    pub fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::Relaxed);
        log::info!("audio_recorder: paused={}", paused);
    }
}
