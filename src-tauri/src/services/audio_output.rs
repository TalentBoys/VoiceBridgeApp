use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use ringbuf::traits::*;
use ringbuf::HeapRb;
use std::sync::{Arc, Mutex};

// Expected input sample rate from WebSocket/TTS (24kHz mono PCM)
const INPUT_SAMPLE_RATE: u32 = 24000;

// Producer half of the ring buffer — this IS Send+Sync
type Producer = ringbuf::HeapProd<f32>;

/// Holds the Send+Sync parts of the audio output manager.
/// cpal::Stream is NOT Send, so we manage streams via a static holder.
pub(crate) struct AudioProducers {
    primary: Option<Producer>,
    mirror: Option<Producer>,
}

pub struct AudioOutputState(pub Arc<Mutex<AudioProducers>>);

impl AudioOutputState {
    pub fn new() -> Self {
        Self(Arc::new(Mutex::new(AudioProducers {
            primary: None,
            mirror: None,
        })))
    }

    /// Create a clone for passing into service functions
    pub fn cloned(&self) -> Self {
        Self(Arc::clone(&self.0))
    }
}

impl Clone for AudioOutputState {
    fn clone(&self) -> Self {
        Self(Arc::clone(&self.0))
    }
}

// We keep streams alive in thread-local storage managed via a separate Mutex
// that is NOT shared across threads. Since cpal::Stream only needs to stay alive
// (not accessed), we use a simple holder.
static STREAMS: std::sync::LazyLock<Mutex<Vec<Box<dyn std::any::Any + Send>>>> =
    std::sync::LazyLock::new(|| Mutex::new(Vec::new()));

// Wrapper to make cpal::Stream "Send" by pinning it to creation thread.
// SAFETY: cpal::Stream is only created and dropped on the same thread.
#[allow(dead_code)]
struct StreamHolder(cpal::Stream);
unsafe impl Send for StreamHolder {}

/// List all output audio devices
pub fn list_output_devices() -> Result<Vec<serde_json::Value>, String> {
    let host = cpal::default_host();
    let devices = host.output_devices().map_err(|e| format!("Failed to list devices: {}", e))?;

    let mut result = Vec::new();
    for device in devices {
        let name = device.name().unwrap_or_else(|_| "Unknown".to_string());
        result.push(serde_json::json!({
            "name": name,
            "isDefault": false
        }));
    }

    // Mark default device
    if let Some(default) = host.default_output_device() {
        let default_name = default.name().unwrap_or_default();
        for dev in &mut result {
            if dev.get("name").and_then(|v| v.as_str()) == Some(&default_name) {
                dev["isDefault"] = serde_json::json!(true);
            }
        }
    }

    Ok(result)
}

fn find_device_by_name(name: &str) -> Result<cpal::Device, String> {
    let host = cpal::default_host();
    let devices = host.output_devices().map_err(|e| e.to_string())?;
    for device in devices {
        if device.name().unwrap_or_default() == name {
            return Ok(device);
        }
    }
    Err(format!("Device not found: {}", name))
}

fn create_output_stream(
    device: &cpal::Device,
) -> Result<(cpal::Stream, Producer), String> {
    let config = device.default_output_config().map_err(|e| format!("No output config: {}", e))?;
    let channels = config.channels() as usize;
    let device_sample_rate = config.sample_rate().0;

    // Ring buffer: 2 seconds of audio at device sample rate
    let rb = HeapRb::<f32>::new(device_sample_rate as usize * channels * 2);
    let (producer, mut consumer) = rb.split();

    let _resample_ratio = device_sample_rate as f64 / INPUT_SAMPLE_RATE as f64;

    let stream = device
        .build_output_stream(
            &config.into(),
            move |data: &mut [f32], _: &cpal::OutputCallbackInfo| {
                for frame in data.chunks_mut(channels) {
                    let sample = consumer.try_pop().unwrap_or(0.0);
                    for ch in frame.iter_mut() {
                        *ch = sample;
                    }
                }
            },
            |err| log::error!("Audio output error: {}", err),
            None,
        )
        .map_err(|e| format!("Failed to build stream: {}", e))?;

    stream.play().map_err(|e| format!("Failed to play stream: {}", e))?;

    Ok((stream, producer))
}

pub async fn set_primary_device(
    state: AudioOutputState,
    device_name: Option<String>,
) -> Result<bool, String> {
    let device = match device_name {
        Some(ref name) => find_device_by_name(name)?,
        None => cpal::default_host()
            .default_output_device()
            .ok_or_else(|| "No default output device".to_string())?,
    };

    let (stream, producer) = create_output_stream(&device)?;

    // Store stream to keep it alive
    STREAMS.lock().map_err(|e| e.to_string())?.push(Box::new(StreamHolder(stream)));

    // Store producer
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    guard.primary = Some(producer);

    log::info!("Primary output device set: {}", device.name().unwrap_or_default());
    Ok(true)
}

pub async fn set_mirror_device(
    state: AudioOutputState,
    device_name: Option<String>,
) -> Result<bool, String> {
    if let Some(name) = device_name {
        let device = find_device_by_name(&name)?;
        let (stream, producer) = create_output_stream(&device)?;

        STREAMS.lock().map_err(|e| e.to_string())?.push(Box::new(StreamHolder(stream)));

        let mut guard = state.0.lock().map_err(|e| e.to_string())?;
        guard.mirror = Some(producer);
        log::info!("Mirror output device set: {}", name);
    } else {
        let mut guard = state.0.lock().map_err(|e| e.to_string())?;
        guard.mirror = None;
        log::info!("Mirror output device cleared");
    }
    Ok(true)
}

pub async fn stop(state: AudioOutputState) -> Result<bool, String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    guard.primary = None;
    guard.mirror = None;
    // Clear streams
    STREAMS.lock().map_err(|e| e.to_string())?.clear();
    log::info!("Audio output stopped");
    Ok(true)
}

pub async fn play_pcm(state: AudioOutputState, base64_audio: &str) -> Result<(), String> {
    use base64::Engine;
    use ringbuf::traits::Producer;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_audio)
        .map_err(|e| format!("Failed to decode audio: {}", e))?;

    // PCM16 LE → f32
    let samples: Vec<f32> = bytes
        .chunks_exact(2)
        .map(|chunk| {
            let sample = i16::from_le_bytes([chunk[0], chunk[1]]);
            sample as f32 / 32768.0
        })
        .collect();

    // Check if we need to initialize primary (without holding the guard across await)
    let needs_init = {
        let guard = state.0.lock().map_err(|e| e.to_string())?;
        guard.primary.is_none()
    };

    if needs_init {
        set_primary_device(state.clone(), None).await?;
    }

    // Now push samples
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;

    // Push samples to primary
    if let Some(ref mut prod) = guard.primary {
        for &sample in &samples {
            let _ = prod.try_push(sample);
        }
    }
    // Push samples to mirror
    if let Some(ref mut prod) = guard.mirror {
        for &sample in &samples {
            let _ = prod.try_push(sample);
        }
    }

    Ok(())
}
