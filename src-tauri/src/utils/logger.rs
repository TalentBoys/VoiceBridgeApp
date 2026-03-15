/// Minimal logging helper wrapping the `log` crate.
/// Usage: `log::info!("something")` — no custom abstraction needed.
/// This module exists only so the `utils` mod compiles cleanly.

#[allow(dead_code)]
pub fn init() {
    let _ = env_logger::try_init();
}
