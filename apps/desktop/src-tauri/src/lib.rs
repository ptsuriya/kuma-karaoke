//! KUMA Karaoke Studio desktop host (D01 scaffold).
//!
//! A single Tauri window serves both the TV Display and Host Control UI
//! for this scaffold ticket; the frontend switches what it renders by
//! route/flag rather than by opening two separate OS windows. Splitting
//! into real separate windows is deferred to a later ticket once the UI
//! has distinct TV/Host views to show.

mod player;

#[tauri::command]
fn ping() -> &'static str {
    "pong"
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .manage(player::Player::default())
        .invoke_handler(tauri::generate_handler![
            ping,
            player::defaults,
            player::list_songs,
            player::prepare_soundfont,
            player::play_song,
            player::stop_song,
            player::position
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::ping;

    #[test]
    fn ping_returns_pong() {
        assert_eq!(ping(), "pong");
    }
}
