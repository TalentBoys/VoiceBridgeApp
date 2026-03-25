pub mod logger;

/// Derive an OpenAI-compatible HTTP base URL from a realtime WebSocket URL.
/// e.g. "ws://host:3000/openai/v1/realtime" -> "http://host:3000/openai"
/// Strips the trailing /v1/realtime path and converts ws(s) to http(s).
pub fn realtime_url_to_http_base(ws_url: &str) -> String {
    let http = ws_url
        .replacen("wss://", "https://", 1)
        .replacen("ws://", "http://", 1);
    // Strip /v1/realtime suffix if present
    http.trim_end_matches("/realtime")
        .trim_end_matches("/v1")
        .to_string()
}
