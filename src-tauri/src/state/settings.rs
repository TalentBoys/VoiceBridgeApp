use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub theme: String,
    #[serde(default)]
    pub language: String,
    pub audio: AudioSettings,
    pub translation: TranslationSettings,
    pub providers: ProviderSettings,
    pub api: ApiSettings,
    pub meeting: MeetingSettings,
    #[serde(default)]
    pub whisper: WhisperSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperSettings {
    /// Whisper model size: "tiny" or "base"
    #[serde(default = "default_whisper_model")]
    pub model: String,
}

fn default_whisper_model() -> String {
    "base".to_string()
}

impl Default for WhisperSettings {
    fn default() -> Self {
        Self {
            model: default_whisper_model(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioSettings {
    pub input_device_id: String,
    pub sample_rate: u32,
    #[serde(default = "default_noise_gate_threshold")]
    pub noise_gate_threshold: f32,
    /// Server VAD silence duration in ms. Lower = shorter segments.
    #[serde(default = "default_silence_duration_ms")]
    pub silence_duration_ms: u32,
    /// Server VAD activation threshold (0.0–1.0). Lower = more sensitive.
    #[serde(default = "default_vad_threshold")]
    pub vad_threshold: f32,
    pub tts_voice: String,
    pub tts_model: String,
    // Local VAD (Silero/MicVAD) parameters
    #[serde(default = "default_local_vad_positive_threshold")]
    pub local_vad_positive_threshold: f32,
    #[serde(default = "default_local_vad_negative_threshold")]
    pub local_vad_negative_threshold: f32,
    #[serde(default = "default_local_vad_min_speech_frames")]
    pub local_vad_min_speech_frames: u32,
    #[serde(default = "default_local_vad_pre_speech_pad_frames")]
    pub local_vad_pre_speech_pad_frames: u32,
    #[serde(default = "default_local_vad_redemption_frames")]
    pub local_vad_redemption_frames: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationSettings {
    pub source_language: String,
    pub target_language: String,
    /// "flash" (Chat API model, default) or "realtime" (GPT Realtime)
    #[serde(default = "default_translation_method")]
    pub translation_method: String,
    /// Custom prompt for GPT Realtime session. Empty = use default.
    #[serde(default)]
    pub realtime_prompt: String,
    /// Custom prompt for fallback Chat translation. Empty = use default.
    #[serde(default)]
    pub fallback_prompt: String,
    /// Number of recent translation pairs to include as context (0–5, default 5).
    #[serde(default = "default_context_count")]
    pub context_count: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderSettings {
    pub summary: String,
    #[serde(default = "default_translation_model")]
    pub translation: String,
}

fn default_noise_gate_threshold() -> f32 {
    0.01
}

fn default_silence_duration_ms() -> u32 {
    500
}

fn default_vad_threshold() -> f32 {
    0.5
}

fn default_local_vad_positive_threshold() -> f32 {
    0.5
}

fn default_local_vad_negative_threshold() -> f32 {
    0.35
}

fn default_local_vad_min_speech_frames() -> u32 {
    3
}

fn default_local_vad_pre_speech_pad_frames() -> u32 {
    1
}

fn default_local_vad_redemption_frames() -> u32 {
    8
}

fn default_translation_model() -> String {
    "gemini-2.5-flash-lite".to_string()
}

fn default_context_count() -> u8 {
    1
}

fn default_translation_method() -> String {
    "flash".to_string()
}

fn default_summary_url() -> String {
    "http://localhost:9988/anthropic/v1".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiSettings {
    pub realtime_url: String,
    pub fallback_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub fallback_api_key: String,
    #[serde(default)]
    pub tts_url: String,
    #[serde(default)]
    pub tts_api_key: String,
    #[serde(default = "default_summary_url")]
    pub summary_url: String,
    #[serde(default)]
    pub summary_api_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingSettings {
    pub auto_save: bool,
    pub data_directory: String,
    /// Recording save directory. Empty string means same as data_directory.
    #[serde(default)]
    pub recording_directory: String,
    /// Whether to record meeting audio as WAV files.
    #[serde(default = "default_enable_recording")]
    pub enable_recording: bool,
    /// Whether to capture a secondary microphone and mix into meeting audio.
    #[serde(default = "default_enable_secondary_mic")]
    pub enable_secondary_mic: bool,
    /// cpal device name for the secondary microphone. Empty = none selected.
    #[serde(default)]
    pub secondary_mic_device_id: String,
}

fn default_enable_recording() -> bool {
    true
}

fn default_enable_secondary_mic() -> bool {
    true
}

impl Default for AppSettings {
    fn default() -> Self {
        let data_dir = dirs::data_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("com.voicebridge.app")
            .join("meetings");

        Self {
            theme: "system".to_string(),
            language: String::new(),
            audio: AudioSettings {
                input_device_id: String::new(),
                sample_rate: 24000,
                noise_gate_threshold: default_noise_gate_threshold(),
                silence_duration_ms: default_silence_duration_ms(),
                vad_threshold: default_vad_threshold(),
                tts_voice: "alloy".to_string(),
                tts_model: "tts-1".to_string(),
                local_vad_positive_threshold: default_local_vad_positive_threshold(),
                local_vad_negative_threshold: default_local_vad_negative_threshold(),
                local_vad_min_speech_frames: default_local_vad_min_speech_frames(),
                local_vad_pre_speech_pad_frames: default_local_vad_pre_speech_pad_frames(),
                local_vad_redemption_frames: default_local_vad_redemption_frames(),
            },
            translation: TranslationSettings {
                source_language: "en".to_string(),
                target_language: "zh".to_string(),
                translation_method: default_translation_method(),
                realtime_prompt: String::new(),
                fallback_prompt: String::new(),
                context_count: default_context_count(),
            },
            providers: ProviderSettings {
                summary: "anthropic--claude-4.6-opus".to_string(),
                translation: "gemini-2.5-flash-lite".to_string(),
            },
            api: ApiSettings {
                realtime_url: "ws://localhost:9988/openai/v1/realtime".to_string(),
                fallback_url: "http://localhost:9988/google/v1beta".to_string(),
                api_key: String::new(),
                fallback_api_key: String::new(),
                tts_url: String::new(),
                tts_api_key: String::new(),
                summary_url: default_summary_url(),
                summary_api_key: String::new(),
            },
            meeting: MeetingSettings {
                auto_save: true,
                data_directory: data_dir.to_string_lossy().to_string(),
                recording_directory: String::new(),
                enable_recording: true,
                enable_secondary_mic: true,
                secondary_mic_device_id: String::new(),
            },
            whisper: WhisperSettings::default(),
        }
    }
}

pub struct SettingsState {
    pub inner: Mutex<AppSettings>,
    pub file_path: Mutex<PathBuf>,
}

impl SettingsState {
    pub fn new() -> Self {
        let config_dir = dirs::data_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("com.voicebridge.app");
        fs::create_dir_all(&config_dir).ok();

        let file_path = config_dir.join("settings.json");
        let settings = if file_path.exists() {
            match fs::read_to_string(&file_path) {
                Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
                Err(_) => AppSettings::default(),
            }
        } else {
            let defaults = AppSettings::default();
            if let Ok(json) = serde_json::to_string_pretty(&defaults) {
                fs::write(&file_path, json).ok();
            }
            defaults
        };

        // Ensure meeting data directory exists
        let meeting_dir = &settings.meeting.data_directory;
        if !meeting_dir.is_empty() {
            fs::create_dir_all(meeting_dir).ok();
        }

        log::info!("Settings loaded from {:?}", file_path);

        Self {
            inner: Mutex::new(settings),
            file_path: Mutex::new(file_path),
        }
    }

    pub fn save(&self) -> Result<(), String> {
        let settings = self.inner.lock().map_err(|e| e.to_string())?;
        let path = self.file_path.lock().map_err(|e| e.to_string())?;
        let json = serde_json::to_string_pretty(&*settings).map_err(|e| e.to_string())?;
        fs::write(&*path, json).map_err(|e| e.to_string())?;
        Ok(())
    }
}
