use crate::state::settings::SettingsState;
use tauri::State;

/// Test the Realtime API WebSocket connection.
/// Attempts a WebSocket handshake and immediately closes.
#[tauri::command]
pub async fn api_test_realtime(
    settings_state: State<'_, SettingsState>,
) -> Result<String, String> {
    let (url, api_key) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        (s.api.realtime_url.clone(), s.api.api_key.clone())
    };

    if url.is_empty() {
        return Err("Realtime API URL is not configured".to_string());
    }

    // Build WebSocket URL with model param
    let ws_url = if url.contains('?') {
        url.clone()
    } else {
        format!("{}?model=gpt-4o-realtime-preview", url)
    };

    let mut request = tokio_tungstenite::tungstenite::client::IntoClientRequest::into_client_request(ws_url.as_str())
        .map_err(|e| format!("Invalid WebSocket URL: {}", e))?;

    if !api_key.is_empty() {
        request.headers_mut().insert(
            "Authorization",
            format!("Bearer {}", api_key)
                .parse()
                .map_err(|e: reqwest::header::InvalidHeaderValue| e.to_string())?,
        );
    }

    let (ws_stream, _) = tokio::time::timeout(
        std::time::Duration::from_secs(10),
        tokio_tungstenite::connect_async(request),
    )
    .await
    .map_err(|_| "Connection timed out after 10s".to_string())?
    .map_err(|e| format!("WebSocket connection failed: {}", e))?;

    // Successfully connected — close gracefully
    let (mut _write, _read) = futures_util::StreamExt::split(ws_stream);
    use futures_util::SinkExt;
    let _ = _write.close().await;

    Ok("Connected successfully".to_string())
}

/// Test the Fast Translation API (HTTP).
/// Sends a minimal translation request to verify connectivity.
#[tauri::command]
pub async fn api_test_fast_translation(
    settings_state: State<'_, SettingsState>,
) -> Result<String, String> {
    let (url, api_key) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        let key = if s.api.fallback_api_key.is_empty() {
            s.api.api_key.clone()
        } else {
            s.api.fallback_api_key.clone()
        };
        (s.api.fallback_url.clone(), key)
    };

    if url.is_empty() {
        return Err("Fast Translation API URL is not configured".to_string());
    }

    let client = build_client(&api_key)?;

    // Send a minimal request to check the endpoint is reachable
    let is_gemini = url.contains("/google/");
    let resp = if is_gemini {
        let body = serde_json::json!({
            "contents": [{"role": "user", "parts": [{"text": "Hi"}]}],
            "generationConfig": {"maxOutputTokens": 1}
        });
        let model = "gemini-2.5-flash-lite";
        client
            .post(format!("{}/models/{}:generateContent", url, model))
            .json(&body)
            .send()
            .await
    } else {
        let body = serde_json::json!({
            "model": "gpt-4o-mini",
            "messages": [{"role": "user", "content": "Hi"}],
            "max_tokens": 1
        });
        client
            .post(format!("{}/chat/completions", url))
            .json(&body)
            .send()
            .await
    };

    let resp = resp.map_err(|e| format!("Request failed: {}", e))?;
    if resp.status().is_success() {
        Ok("Connected successfully".to_string())
    } else {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        Err(format!("API error: {} - {}", status, body))
    }
}

/// Test the Summary API (HTTP).
/// Sends a minimal request to the configured summary endpoint.
#[tauri::command]
pub async fn api_test_summary(
    settings_state: State<'_, SettingsState>,
) -> Result<String, String> {
    let (url, api_key) = {
        let s = settings_state.inner.lock().map_err(|e| e.to_string())?;
        let u = if s.api.summary_url.is_empty() {
            s.api.fallback_url.clone()
        } else {
            s.api.summary_url.clone()
        };
        let key = if s.api.summary_api_key.is_empty() {
            if s.api.fallback_api_key.is_empty() {
                s.api.api_key.clone()
            } else {
                s.api.fallback_api_key.clone()
            }
        } else {
            s.api.summary_api_key.clone()
        };
        (u, key)
    };

    if url.is_empty() {
        return Err("Summary API URL is not configured".to_string());
    }

    let client = build_client(&api_key)?;

    let is_anthropic = url.contains("/anthropic/");
    let is_gemini = url.contains("/google/");

    let resp = if is_anthropic {
        let body = serde_json::json!({
            "model": "anthropic--claude-4.6-opus",
            "max_tokens": 1,
            "messages": [{"role": "user", "content": "Hi"}]
        });
        client
            .post(format!("{}/messages", url.trim_end_matches('/')))
            .json(&body)
            .send()
            .await
    } else if is_gemini {
        let body = serde_json::json!({
            "contents": [{"role": "user", "parts": [{"text": "Hi"}]}],
            "generationConfig": {"maxOutputTokens": 1}
        });
        client
            .post(format!("{}/models/gemini-2.5-flash:generateContent", url))
            .json(&body)
            .send()
            .await
    } else {
        let body = serde_json::json!({
            "model": "gpt-4o-mini",
            "messages": [{"role": "user", "content": "Hi"}],
            "max_tokens": 1
        });
        client
            .post(format!("{}/chat/completions", url))
            .json(&body)
            .send()
            .await
    };

    let resp = resp.map_err(|e| format!("Request failed: {}", e))?;
    if resp.status().is_success() {
        Ok("Connected successfully".to_string())
    } else {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        Err(format!("API error: {} - {}", status, body))
    }
}

fn build_client(api_key: &str) -> Result<reqwest::Client, String> {
    if !api_key.is_empty() {
        let mut headers = reqwest::header::HeaderMap::new();
        let value = reqwest::header::HeaderValue::from_str(&format!("Bearer {}", api_key))
            .map_err(|e| e.to_string())?;
        headers.insert(reqwest::header::AUTHORIZATION, value);
        reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .default_headers(headers)
            .build()
            .map_err(|e| e.to_string())
    } else {
        reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .build()
            .map_err(|e| e.to_string())
    }
}

/// List available models from an API endpoint.
/// Returns a list of model ID strings.
#[tauri::command]
pub async fn api_list_models(
    url: String,
    api_key: String,
) -> Result<Vec<String>, String> {
    if url.is_empty() {
        return Err("API URL is not configured".to_string());
    }

    let client = build_client(&api_key)?;
    let is_gemini = url.contains("/google/");

    let models_url = format!("{}/models", url.trim_end_matches('/'));

    let resp = client
        .get(&models_url)
        .send()
        .await
        .map_err(|e| format!("Failed to list models: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("List models API error: {} - {}", status, body));
    }

    let body: serde_json::Value = resp.json().await
        .map_err(|e| format!("Failed to parse models response: {}", e))?;

    let mut model_ids: Vec<String> = Vec::new();

    if is_gemini {
        // Gemini: { models: [{ name: "models/gemini-2.5-flash", ... }] }
        if let Some(models) = body.get("models").and_then(|v| v.as_array()) {
            for m in models {
                if let Some(name) = m.get("name").and_then(|v| v.as_str()) {
                    let id = name.strip_prefix("models/").unwrap_or(name);
                    model_ids.push(id.to_string());
                }
            }
        }
    } else {
        // OpenAI / Anthropic: { data: [{ id: "model-name", ... }] }
        if let Some(data) = body.get("data").and_then(|v| v.as_array()) {
            for m in data {
                if let Some(id) = m.get("id").and_then(|v| v.as_str()) {
                    model_ids.push(id.to_string());
                }
            }
        }
    }

    model_ids.sort();
    Ok(model_ids)
}
