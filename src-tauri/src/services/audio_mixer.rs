use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// cpal::Stream is NOT Send — wrap it so we can store in a static.
#[allow(dead_code)]
struct StreamHolder(cpal::Stream);
unsafe impl Send for StreamHolder {}

/// Ring buffer for secondary mic PCM16 samples.
struct SecondaryBuffer {
    samples: Vec<i16>,
    write_pos: usize,
    read_pos: usize,
    capacity: usize,
}

impl SecondaryBuffer {
    fn new(capacity: usize) -> Self {
        Self {
            samples: vec![0i16; capacity],
            write_pos: 0,
            read_pos: 0,
            capacity,
        }
    }

    /// Write samples into the ring buffer, overwriting oldest data if full.
    fn write(&mut self, data: &[i16]) {
        for &s in data {
            self.samples[self.write_pos] = s;
            self.write_pos = (self.write_pos + 1) % self.capacity;
            // If write catches up to read, advance read (drop oldest)
            if self.write_pos == self.read_pos {
                self.read_pos = (self.read_pos + 1) % self.capacity;
            }
        }
    }

    /// Read up to `count` samples. Returns available samples padded with zeros if short.
    fn read(&mut self, count: usize) -> Vec<i16> {
        let mut out = Vec::with_capacity(count);
        for _ in 0..count {
            if self.read_pos != self.write_pos {
                out.push(self.samples[self.read_pos]);
                self.read_pos = (self.read_pos + 1) % self.capacity;
            } else {
                out.push(0); // No data available, pad with silence
            }
        }
        out
    }

    /// Read the most recent `count` samples (for VAD mode where speech segments
    /// arrive with gaps). Skips any accumulated samples older than `count` so the
    /// secondary mic audio is time-aligned with the speech segment.
    fn read_latest(&mut self, count: usize) -> Vec<i16> {
        // Calculate how many samples are available in the buffer
        let available = if self.write_pos >= self.read_pos {
            self.write_pos - self.read_pos
        } else {
            self.capacity - self.read_pos + self.write_pos
        };

        // Skip old samples to only keep the most recent `count`
        if available > count {
            let skip = available - count;
            self.read_pos = (self.read_pos + skip) % self.capacity;
        }

        // Now read up to `count` samples
        self.read(count)
    }
}

struct MixerInner {
    _stream: StreamHolder,
    running: Arc<AtomicBool>,
    muted: Arc<AtomicBool>,
    buffer: Arc<std::sync::Mutex<SecondaryBuffer>>,
}

/// Active secondary mic captures keyed by session ID.
static MIXERS: std::sync::LazyLock<std::sync::Mutex<HashMap<String, MixerInner>>> =
    std::sync::LazyLock::new(|| std::sync::Mutex::new(HashMap::new()));

/// Number of PCM16 samples to accumulate before writing to ring buffer.
const CHUNK_SAMPLES: usize = 1024;

/// Start a secondary mic capture for mixing into the given session's audio.
/// Resamples to `target_sample_rate` (24000 for realtime, 16000 for VAD).
pub fn start_secondary(
    session_id: &str,
    device_name: &str,
    target_sample_rate: u32,
    noise_gate_threshold: f32,
) -> Result<(), String> {
    // Stop any existing secondary for this session
    stop_secondary(session_id);

    let host = cpal::default_host();
    let device = host
        .input_devices()
        .map_err(|e| format!("Failed to list input devices: {}", e))?
        .find(|d| d.name().unwrap_or_default() == device_name)
        .ok_or_else(|| format!("Secondary mic not found: {}", device_name))?;

    let config = device
        .default_input_config()
        .map_err(|e| format!("No input config for {}: {}", device_name, e))?;

    let device_rate = config.sample_rate().0;
    let channels = config.channels() as usize;

    log::info!(
        "[{}] audio_mixer: starting secondary capture on '{}' (rate={}, ch={}, target={}Hz)",
        session_id, device_name, device_rate, channels, target_sample_rate
    );

    let running = Arc::new(AtomicBool::new(true));
    let running_clone = running.clone();
    let muted = Arc::new(AtomicBool::new(false));
    let muted_clone = muted.clone();

    // Ring buffer: ~2 seconds at target rate
    let buf_capacity = target_sample_rate as usize * 2;
    let buffer = Arc::new(std::sync::Mutex::new(SecondaryBuffer::new(buf_capacity)));
    let buffer_clone = buffer.clone();

    let mut accum: Vec<i16> = Vec::with_capacity(CHUNK_SAMPLES * 2);
    let resample_ratio = target_sample_rate as f64 / device_rate as f64;
    let mut resample_pos: f64 = 0.0;

    let _noise_gate = noise_gate_threshold;
    let sid = session_id.to_string();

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
                    // Mono downmix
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

                        if accum.len() >= CHUNK_SAMPLES {
                            // Write accumulated chunk to ring buffer
                            if let Ok(mut buf) = buffer_clone.lock() {
                                buf.write(&accum);
                            }
                            accum.clear();
                        }
                    }
                }
            },
            move |err| log::error!("audio_mixer stream error: {}", err),
            None,
        )
        .map_err(|e| format!("Failed to build secondary input stream: {}", e))?;

    stream
        .play()
        .map_err(|e| format!("Failed to start secondary input stream: {}", e))?;

    let mut guard = MIXERS.lock().map_err(|e| e.to_string())?;
    guard.insert(sid.clone(), MixerInner {
        _stream: StreamHolder(stream),
        running,
        muted,
        buffer,
    });

    log::info!("[{}] audio_mixer: secondary capture running on '{}'", session_id, device_name);
    Ok(())
}

/// Stop the secondary mic capture for a session.
pub fn stop_secondary(session_id: &str) {
    if let Ok(mut guard) = MIXERS.lock() {
        if let Some(inner) = guard.remove(session_id) {
            inner.running.store(false, Ordering::Relaxed);
            log::info!("[{}] audio_mixer: secondary capture stopped", session_id);
        }
    }
}

/// Mute/unmute secondary capture (stream stays alive).
pub fn set_secondary_muted(session_id: &str, muted: bool) {
    if let Ok(guard) = MIXERS.lock() {
        if let Some(ref inner) = guard.get(session_id) {
            inner.muted.store(muted, Ordering::Relaxed);
            log::info!("[{}] audio_mixer: secondary muted={}", session_id, muted);
        }
    }
}

/// Mix secondary mic audio into a WAV base64 string (with header).
/// Decodes the WAV, mixes secondary samples, re-encodes to WAV base64.
/// If no secondary capture is active, returns the input unchanged.
pub fn mix_wav_with_secondary(session_id: &str, wav_base64: &str) -> String {
    // Check if mixer exists for this session
    let buffer = match MIXERS.lock() {
        Ok(guard) => match guard.get(session_id) {
            Some(inner) => {
                if inner.muted.load(Ordering::Relaxed) {
                    log::info!("[{}] audio_mixer: mix_wav skipped (muted)", session_id);
                    return wav_base64.to_string();
                }
                inner.buffer.clone()
            }
            None => {
                log::info!("[{}] audio_mixer: mix_wav skipped (no mixer)", session_id);
                return wav_base64.to_string();
            }
        },
        Err(_) => return wav_base64.to_string(),
    };

    // Decode base64 -> WAV bytes
    use base64::Engine;
    let wav_bytes = match base64::engine::general_purpose::STANDARD.decode(wav_base64) {
        Ok(b) => b,
        Err(_) => return wav_base64.to_string(),
    };

    // Parse WAV
    let cursor = std::io::Cursor::new(&wav_bytes);
    let reader = match hound::WavReader::new(cursor) {
        Ok(r) => r,
        Err(_) => return wav_base64.to_string(),
    };
    let spec = reader.spec();
    let samples_i16: Vec<i16> = match reader.into_samples::<i16>().collect::<Result<Vec<_>, _>>() {
        Ok(s) => s,
        Err(_) => return wav_base64.to_string(),
    };

    if samples_i16.is_empty() {
        return wav_base64.to_string();
    }

    // Convert stereo to mono sample count for secondary read
    let mono_count = if spec.channels == 2 {
        samples_i16.len() / 2
    } else {
        samples_i16.len()
    };

    // Read the most recent secondary samples, time-aligned with the speech segment.
    // Uses read_latest to skip old buffered audio from silence gaps between segments.
    let secondary = match buffer.lock() {
        Ok(mut buf) => buf.read_latest(mono_count),
        Err(_) => return wav_base64.to_string(),
    };

    // Mix
    let mixed: Vec<i16> = if spec.channels == 2 {
        samples_i16
            .chunks(2)
            .zip(secondary.iter())
            .flat_map(|(ch, &sec)| {
                let l = (ch[0] as i32 + sec as i32).clamp(-32768, 32767) as i16;
                let r = (ch.get(1).copied().unwrap_or(0) as i32 + sec as i32).clamp(-32768, 32767) as i16;
                [l, r]
            })
            .collect()
    } else {
        samples_i16
            .iter()
            .zip(secondary.iter())
            .map(|(&a, &b)| (a as i32 + b as i32).clamp(-32768, 32767) as i16)
            .collect()
    };

    // Re-encode to WAV
    let mut wav_out = Vec::new();
    {
        let cursor = std::io::Cursor::new(&mut wav_out);
        let mut writer = match hound::WavWriter::new(cursor, spec) {
            Ok(w) => w,
            Err(_) => return wav_base64.to_string(),
        };
        for &s in &mixed {
            if writer.write_sample(s).is_err() {
                return wav_base64.to_string();
            }
        }
        if writer.finalize().is_err() {
            return wav_base64.to_string();
        }
    }

    log::info!("[{}] audio_mixer: mixed WAV with secondary ({} mono samples)", session_id, mono_count);
    base64::engine::general_purpose::STANDARD.encode(&wav_out)
}
pub fn mix_with_secondary(session_id: &str, primary_b64: &str) -> String {
    let mixer = match MIXERS.lock() {
        Ok(guard) => match guard.get(session_id) {
            Some(inner) => inner.buffer.clone(),
            None => return primary_b64.to_string(),
        },
        Err(_) => return primary_b64.to_string(),
    };

    // Decode primary base64 -> PCM16 i16 samples
    use base64::Engine;
    let primary_bytes = match base64::engine::general_purpose::STANDARD.decode(primary_b64) {
        Ok(b) => b,
        Err(_) => return primary_b64.to_string(),
    };

    let primary_samples: Vec<i16> = primary_bytes
        .chunks_exact(2)
        .map(|c| i16::from_le_bytes([c[0], c[1]]))
        .collect();

    let sample_count = primary_samples.len();
    if sample_count == 0 {
        return primary_b64.to_string();
    }

    // Read matching number of secondary samples
    let secondary_samples = match mixer.lock() {
        Ok(mut buf) => buf.read(sample_count),
        Err(_) => return primary_b64.to_string(),
    };

    // Mix: sample-add with saturation clipping
    let mixed: Vec<i16> = primary_samples
        .iter()
        .zip(secondary_samples.iter())
        .map(|(&a, &b)| {
            let sum = a as i32 + b as i32;
            sum.clamp(-32768, 32767) as i16
        })
        .collect();

    // Re-encode to base64
    let mixed_bytes: Vec<u8> = mixed.iter().flat_map(|s| s.to_le_bytes()).collect();
    base64::engine::general_purpose::STANDARD.encode(&mixed_bytes)
}
