fn main() {
    // Packaged builds serve the frontend over a real http:// origin (see
    // lib.rs), which Tauri treats as "remote" and always enforces ACL on
    // custom app commands for. Declare them here so `allow-<command>`
    // permissions exist to grant in capabilities/default.json.
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "ping",
            "open_stage_window",
            "close_stage_window",
            "defaults",
            "list_songs",
            "prepare_soundfont",
            "play_song",
            "stop_song",
            "position",
            "prepare_next",
            "fade_out",
            "set_transition",
            "set_eq",
            "set_live",
            "cancel_next",
            "set_paused",
            "set_volume",
            "set_loudness",
            "set_synth_fx",
            "list_drum_kits",
            "list_soundfonts",
            "search_lyrics",
            "chrome_stage_start",
            "chrome_stage_stop",
            "chrome_stage_available",
            "chrome_stage_hidden",
            "open_web_ui",
            "set_web_mode",
        ])),
    )
    .expect("failed to run tauri-build");
}
