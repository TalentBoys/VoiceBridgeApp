use crate::services::audio_output::AudioOutputState;
use tauri::State;

#[tauri::command]
pub async fn audio_output_set_primary(
    device_name: Option<String>,
    audio_state: State<'_, AudioOutputState>,
) -> Result<bool, String> {
    crate::services::audio_output::set_primary_device(audio_state.cloned(), device_name).await
}

#[tauri::command]
pub async fn audio_output_set_mirror(
    device_name: Option<String>,
    audio_state: State<'_, AudioOutputState>,
) -> Result<bool, String> {
    crate::services::audio_output::set_mirror_device(audio_state.cloned(), device_name).await
}

#[tauri::command]
pub async fn audio_output_stop(
    audio_state: State<'_, AudioOutputState>,
) -> Result<bool, String> {
    crate::services::audio_output::stop(audio_state.cloned()).await
}

#[tauri::command]
pub fn audio_output_list_devices() -> Result<Vec<serde_json::Value>, String> {
    crate::services::audio_output::list_output_devices()
}

#[tauri::command]
pub async fn audio_play_pcm(
    base64_audio: String,
    audio_state: State<'_, AudioOutputState>,
) -> Result<(), String> {
    crate::services::audio_output::play_pcm(audio_state.cloned(), &base64_audio).await
}
