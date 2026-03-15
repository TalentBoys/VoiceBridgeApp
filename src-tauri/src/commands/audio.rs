use cpal::traits::{DeviceTrait, HostTrait};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceInfo {
    pub device_id: String,
    pub label: String,
    pub kind: String,
    pub is_virtual_device: bool,
    pub virtual_type: Option<String>,
}

// Known virtual audio device patterns
fn detect_virtual_device(label: &str) -> (bool, Option<String>) {
    let lower = label.to_lowercase();
    if lower.contains("blackhole") {
        return (true, Some("blackhole".to_string()));
    }
    if lower.contains("microsoft teams audio") {
        return (true, Some("teams".to_string()));
    }
    if lower.contains("zoomaudiodevice") {
        return (true, Some("zoom".to_string()));
    }
    if lower.contains("loopback") {
        return (true, Some("loopback".to_string()));
    }
    if lower.contains("soundflower") {
        return (true, Some("soundflower".to_string()));
    }
    (false, None)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawDevice {
    pub device_id: String,
    pub label: String,
    pub kind: String,
}

#[tauri::command]
pub fn audio_parse_devices(devices: Vec<RawDevice>) -> Vec<AudioDeviceInfo> {
    devices
        .into_iter()
        .filter(|d| d.kind == "audioinput" || d.kind == "audiooutput")
        .map(|d| {
            let (is_virtual, vtype) = detect_virtual_device(&d.label);
            let label = if d.label.is_empty() {
                format!("Unknown Device ({})", &d.device_id[..8.min(d.device_id.len())])
            } else {
                d.label
            };
            AudioDeviceInfo {
                device_id: d.device_id,
                label,
                kind: d.kind,
                is_virtual_device: is_virtual,
                virtual_type: vtype,
            }
        })
        .collect()
}

/// List input devices natively via cpal — returns all devices the OS exposes,
/// including virtual devices (Teams, BlackHole, etc.) that WKWebView may hide.
#[tauri::command]
pub fn audio_list_input_devices() -> Result<Vec<AudioDeviceInfo>, String> {
    let host = cpal::default_host();
    let devices = host
        .input_devices()
        .map_err(|e| format!("Failed to list input devices: {}", e))?;

    let default_name = host
        .default_input_device()
        .and_then(|d| d.name().ok());

    let mut result = Vec::new();
    for device in devices {
        let name = device.name().unwrap_or_else(|_| "Unknown".to_string());
        let (is_virtual, vtype) = detect_virtual_device(&name);
        result.push(AudioDeviceInfo {
            // Use device name as ID for cpal-based devices
            device_id: name.clone(),
            label: name,
            kind: "audioinput".to_string(),
            is_virtual_device: is_virtual,
            virtual_type: vtype,
        });
    }

    // Mark default device by prepending info
    if let Some(ref def_name) = default_name {
        for dev in &mut result {
            if &dev.label == def_name {
                dev.label = format!("{} (Default)", dev.label);
            }
        }
    }

    Ok(result)
}

/// List output devices natively via cpal
#[tauri::command]
pub fn audio_list_output_devices() -> Result<Vec<AudioDeviceInfo>, String> {
    let host = cpal::default_host();
    let devices = host
        .output_devices()
        .map_err(|e| format!("Failed to list output devices: {}", e))?;

    let default_name = host
        .default_output_device()
        .and_then(|d| d.name().ok());

    let mut result = Vec::new();
    for device in devices {
        let name = device.name().unwrap_or_else(|_| "Unknown".to_string());
        let (is_virtual, vtype) = detect_virtual_device(&name);
        result.push(AudioDeviceInfo {
            device_id: name.clone(),
            label: name,
            kind: "audiooutput".to_string(),
            is_virtual_device: is_virtual,
            virtual_type: vtype,
        });
    }

    if let Some(ref def_name) = default_name {
        for dev in &mut result {
            if &dev.device_id == def_name {
                dev.label = format!("{} (Default)", dev.label);
            }
        }
    }

    Ok(result)
}
