//! KUMA Karaoke Studio desktop host (D01 scaffold).
//!
//! A single Tauri window serves both the TV Display and Host Control UI
//! for this scaffold ticket; the frontend switches what it renders by
//! route/flag rather than by opening two separate OS windows. Splitting
//! into real separate windows is deferred to a later ticket once the UI
//! has distinct TV/Host views to show.

mod player;

// Runs inside every frame, including the cross-origin YouTube embed iframe,
// where it installs the vocal-cut / EQ Web Audio graph (docs/adr/0006).
// The guard keeps the pitch library out of every other frame.
const INIT_SCRIPT: &str = concat!(
    "(() => {\nif (window === window.top || !/(^|\\.)youtube(-nocookie)?\\.com$/.test(location.hostname)) return;\n",
    include_str!("../vendor/signalsmith-stretch.js"),
    "\n",
    include_str!("../youtube-embed.js"),
    "\n})();",
);

#[tauri::command]
fn ping() -> &'static str {
    "pong"
}

// A packaged build serves the frontend from the `tauri://localhost`
// custom-protocol origin by default. The YouTube IFrame API's origin/
// referrer check rejects embeds from that origin (surfaces as player
// error 153), so the packaged build instead serves the same frontend
// over a real `http://localhost:<port>` origin via tauri-plugin-localhost.
// Dev mode is unaffected: it keeps using Vite's dev server origin.
#[cfg(not(debug_assertions))]
const LOCALHOST_PORT: u16 = 9527;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .manage(player::Player::default());

    #[cfg(not(debug_assertions))]
    {
        builder = builder.plugin(tauri_plugin_localhost::Builder::new(LOCALHOST_PORT).build());
    }

    builder
        .setup(|app| {
            #[cfg(debug_assertions)]
            let url = "http://localhost:1420".parse().expect("valid url");
            #[cfg(not(debug_assertions))]
            let url = format!("http://localhost:{LOCALHOST_PORT}")
                .parse()
                .expect("valid url");

            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::External(url))
                .title("KUMA Karaoke")
                .inner_size(1280.0, 800.0)
                .initialization_script_for_all_frames(INIT_SCRIPT)
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ping,
            player::defaults,
            player::list_songs,
            player::prepare_soundfont,
            player::play_song,
            player::prepare_next,
            player::fade_out,
            player::set_transition,
            player::set_eq,
            player::set_live,
            player::cancel_next,
            player::set_paused,
            player::set_volume,
            player::stop_song,
            player::position
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::ping;

    // A command missing from either list builds fine but is rejected at
    // runtime with "not allowed by ACL", which only shows in the packaged app.
    #[test]
    fn every_registered_command_is_declared_and_permitted() {
        let lib = include_str!("lib.rs");
        let build = include_str!("../build.rs");
        let capability = include_str!("../capabilities/default.json");
        let handlers = lib
            .split_once("generate_handler![")
            .and_then(|(_, rest)| rest.split_once(']'))
            .expect("handler list")
            .0;
        for path in handlers.split(',').map(str::trim).filter(|p| !p.is_empty()) {
            let name = path.rsplit("::").next().expect("command name");
            assert!(build.contains(&format!("\"{name}\"")), "{name} missing in build.rs");
            let permission = format!("\"allow-{}\"", name.replace('_', "-"));
            assert!(capability.contains(&permission), "{name} missing in capability");
        }
    }

    #[test]
    fn ping_returns_pong() {
        assert_eq!(ping(), "pong");
    }
}
