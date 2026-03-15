use crate::state::settings::{AppSettings, SettingsState};
use tauri::State;

#[tauri::command]
pub fn settings_get_all(state: State<'_, SettingsState>) -> Result<AppSettings, String> {
    let settings = state.inner.lock().map_err(|e| e.to_string())?;
    Ok(settings.clone())
}

#[tauri::command]
pub fn settings_get(key: String, state: State<'_, SettingsState>) -> Result<serde_json::Value, String> {
    let settings = state.inner.lock().map_err(|e| e.to_string())?;
    let full = serde_json::to_value(&*settings).map_err(|e| e.to_string())?;
    Ok(full.get(&key).cloned().unwrap_or(serde_json::Value::Null))
}

#[tauri::command]
pub fn settings_set(key: String, value: serde_json::Value, state: State<'_, SettingsState>) -> Result<bool, String> {
    let mut settings = state.inner.lock().map_err(|e| e.to_string())?;
    let mut full = serde_json::to_value(&*settings).map_err(|e| e.to_string())?;
    if let Some(obj) = full.as_object_mut() {
        obj.insert(key, value);
    }
    *settings = serde_json::from_value(full).map_err(|e| e.to_string())?;
    drop(settings);
    state.save()?;
    Ok(true)
}

#[tauri::command]
pub fn settings_update(partial: serde_json::Value, state: State<'_, SettingsState>) -> Result<bool, String> {
    let mut settings = state.inner.lock().map_err(|e| e.to_string())?;
    let mut full = serde_json::to_value(&*settings).map_err(|e| e.to_string())?;
    if let (Some(base), Some(updates)) = (full.as_object_mut(), partial.as_object()) {
        for (k, v) in updates {
            base.insert(k.clone(), v.clone());
        }
    }
    *settings = serde_json::from_value(full).map_err(|e| e.to_string())?;
    drop(settings);
    state.save()?;
    Ok(true)
}

#[tauri::command]
pub fn settings_reset(state: State<'_, SettingsState>) -> Result<bool, String> {
    let mut settings = state.inner.lock().map_err(|e| e.to_string())?;
    *settings = AppSettings::default();
    drop(settings);
    state.save()?;
    Ok(true)
}
