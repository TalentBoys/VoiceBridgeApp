// Prevents additional console window on Windows in release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod services;
mod state;
mod utils;

use state::settings::SettingsState;
use state::meeting_store::MeetingStoreState;
use state::learning_store::LearningStoreState;
use services::realtime::RealtimeState;
use services::gemini_vad::GeminiVadState;
use services::audio_output::AudioOutputState;
use services::audio_recorder::AudioRecorderState;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;

fn main() {
    env_logger::init();

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(SettingsState::new())
        .manage(MeetingStoreState::new())
        .manage(LearningStoreState::new())
        .manage(RealtimeState(Arc::new(Mutex::new(HashMap::new()))))
        .manage(GeminiVadState::new())
        .manage(AudioOutputState::new())
        .manage(AudioRecorderState::new())
        .invoke_handler(tauri::generate_handler![
            // Settings
            commands::settings::settings_get_all,
            commands::settings::settings_get,
            commands::settings::settings_set,
            commands::settings::settings_update,
            commands::settings::settings_reset,
            // Audio devices
            commands::audio::audio_parse_devices,
            commands::audio::audio_list_input_devices,
            commands::audio::audio_list_output_devices,
            // Meeting
            commands::meeting::meeting_create,
            commands::meeting::meeting_stop,
            commands::meeting::meeting_pause,
            commands::meeting::meeting_resume,
            commands::meeting::meeting_list,
            commands::meeting::meeting_load,
            commands::meeting::meeting_delete,
            commands::meeting::meeting_rename,
            commands::meeting::meeting_delete_batch,
            commands::meeting::meeting_add_entry,
            commands::meeting::meeting_update_last_entry,
            commands::meeting::meeting_update_speaker_map,
            commands::meeting::meeting_copy_audio,
            commands::meeting::recorder_write_chunk,
            // Realtime
            commands::realtime::realtime_connect,
            commands::realtime::realtime_disconnect,
            commands::realtime::realtime_get_state,
            commands::realtime::realtime_send_audio_chunk,
            commands::realtime::realtime_start_native_capture,
            commands::realtime::realtime_stop_native_capture,
            commands::realtime::realtime_set_native_capture_muted,
            commands::realtime::realtime_native_capture_active,
            // Gemini VAD
            commands::gemini_vad::gemini_vad_start,
            commands::gemini_vad::gemini_vad_stop,
            commands::gemini_vad::gemini_vad_stream_transcribe,
            commands::gemini_vad::vad_start_native_stream,
            commands::gemini_vad::vad_stop_native_stream,
            // TTS
            commands::tts::tts_synthesize,
            commands::tts::tts_list_speakers,
            commands::tts::tts_register_speaker,
            // Summary
            commands::summary::summary_generate,
            commands::summary::summary_translate,
            // Learning
            commands::learning::learning_transcribe,
            commands::learning::learning_translate,
            commands::learning::learning_history_list,
            commands::learning::learning_history_add,
            commands::learning::learning_history_delete,
            commands::learning::learning_history_clear,
            commands::learning::learning_transcribe_file,
            commands::learning::learning_save_file,
            commands::learning::learning_save_wav,
            // Audio output
            commands::audio_output::audio_output_set_primary,
            commands::audio_output::audio_output_set_mirror,
            commands::audio_output::audio_output_stop,
            commands::audio_output::audio_output_list_devices,
            commands::audio_output::audio_play_pcm,
            // API tests
            commands::api_test::api_test_realtime,
            commands::api_test::api_test_fast_translation,
            commands::api_test::api_test_summary,
            commands::api_test::api_list_models,
        ])
        .run(tauri::generate_context!())
        .expect("error while running VoiceBridge");
}
