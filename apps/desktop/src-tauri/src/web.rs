//! KUMA in the browser: the same UI, open in the user's own Chrome, with this
//! app behind it as the sound engine.
//!
//! YouTube stops sending clips to the Chrome that `chrome_stage` drives, but
//! plays them in full in an ordinary one, where the KUMA Key extension can
//! change their key (docs/PLAN-web.md). A browser page cannot call Tauri
//! commands, so this module answers them over a WebSocket on this machine:
//! `{id, cmd, args}` in, `{id, ok}` or `{id, err}` out, and `{event, payload}`
//! for what the player announces. Only pages this app serves may connect.

use std::{
    collections::HashMap,
    fs,
    net::{TcpListener, TcpStream},
    path::PathBuf,
    sync::{Arc, Mutex, mpsc},
    thread,
};

use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tauri::{AppHandle, Listener, Manager};
use tungstenite::{
    Message, WebSocket,
    handshake::server::{ErrorResponse, Request, Response},
    protocol::Role,
};

use crate::player;

/// What the player announces to the UI.
const EVENTS: [&str; 2] = ["deck-switching", "deck-switched"];
/// Commands that read files or build a song: each gets a thread, so the lyric
/// clock and the volume never wait behind them.
const SLOW: [&str; 7] = [
    "list_songs",
    "search_lyrics",
    "prepare_soundfont",
    "play_song",
    "prepare_next",
    "list_drum_kits",
    "list_soundfonts",
];

/// The MIDI song that sounds, so a page opened (or reloaded) in the middle of
/// it carries on from there instead of starting the queue over it.
#[derive(Default)]
struct NowSounding {
    /// What `play_song` or `deck-switched` told the UI about it.
    info: Option<Value>,
    /// The arguments it was started with: `folder`, `id`, `pitch`, `speed`.
    song: Value,
    /// The arguments of the song waiting to follow it.
    prepared: Value,
    paused: bool,
}

pub struct Web(Mutex<NowSounding>);

impl Default for Web {
    fn default() -> Self {
        Self(Mutex::default())
    }
}

/// Notes what a finished command did to the song that sounds.
fn remember(app: &AppHandle, cmd: &str, args: &Value, value: &Value) {
    let web = app.state::<Web>();
    let mut now = web.0.lock().unwrap_or_else(|e| e.into_inner());
    match cmd {
        "play_song" => {
            *now = NowSounding { info: Some(value.clone()), song: args.clone(), ..Default::default() };
        }
        "prepare_next" => now.prepared = args.clone(),
        "cancel_next" => now.prepared = Value::Null,
        "set_paused" => now.paused = args.get("paused").and_then(Value::as_bool).unwrap_or(false),
        "stop_song" => *now = NowSounding::default(),
        _ => {}
    }
}

/// The song that sounds now, or null.
fn now_playing(app: &AppHandle) -> Value {
    let position = player::position(app.state::<player::Player>());
    let web = app.state::<Web>();
    let now = web.0.lock().unwrap_or_else(|e| e.into_inner());
    let (Some(position), Some(info)) = (position, &now.info) else { return Value::Null };
    let same = info.get("generation").and_then(Value::as_u64) == Some(position.generation);
    if !same || position.finished || position.seconds < 0.0 {
        return Value::Null;
    }
    json!({ "info": info, "song": now.song, "paused": now.paused, "seconds": position.seconds })
}

type Outbox = mpsc::Sender<String>;
type Pages = Arc<Mutex<HashMap<u64, Outbox>>>;

/// Where the browser UI's settings and the mode are kept.
fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = match std::env::var_os("KUMA_DATA_DIR") {
        Some(dir) => PathBuf::from(dir),
        None => app.path().app_data_dir().map_err(|error| error.to_string())?,
    };
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}

/// Whether the app starts as the engine behind the browser UI.
pub fn enabled(app: &AppHandle) -> bool {
    std::env::var_os("KUMA_WEB").is_some()
        || data_dir(app).is_ok_and(|dir| dir.join("web-mode").exists())
}

/// Saves the UI's settings. They hold the room's host token, so only this
/// user may read the file.
fn save_storage(app: &AppHandle, contents: &str) -> Result<(), String> {
    let path = data_dir(app)?.join("ui-storage.json");
    let draft = path.with_extension("tmp");
    fs::write(&draft, contents).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&draft, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&draft, &path).map_err(|error| error.to_string())
}

/// Switches between the app's own window and the browser, keeping the
/// settings, and starts the app again.
#[tauri::command]
pub fn set_web_mode(app: AppHandle, on: bool, storage: Option<String>) -> Result<(), String> {
    let flag = data_dir(&app)?.join("web-mode");
    if on {
        if let Some(storage) = storage {
            save_storage(&app, &storage)?;
        }
        fs::write(&flag, "1").map_err(|error| error.to_string())?;
    } else if flag.exists() {
        fs::remove_file(&flag).map_err(|error| error.to_string())?;
    }
    app.restart();
}

/// Opens the UI in Chrome.
#[tauri::command]
pub fn open_web_ui() -> Result<(), String> {
    let url = crate::app_url();
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("/usr/bin/open").args(["-a", "Google Chrome", &url]).status();
    #[cfg(not(target_os = "macos"))]
    let result = std::process::Command::new("cmd").args(["/C", "start", "chrome", &url]).status();
    match result {
        Ok(status) if status.success() => Ok(()),
        _ => Err("เปิด Google Chrome ไม่ได้".to_owned()),
    }
}

fn arg<T: DeserializeOwned>(args: &Value, name: &str) -> Result<T, String> {
    let value = args.get(name).cloned().unwrap_or(Value::Null);
    serde_json::from_value(value).map_err(|error| format!("{name}: {error}"))
}

fn reply<T: serde::Serialize>(value: T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|error| error.to_string())
}

/// Runs one command, with the names and arguments the UI uses for Tauri.
fn dispatch(app: &AppHandle, cmd: &str, a: &Value) -> Result<Value, String> {
    let state = || app.state::<player::Player>();
    match cmd {
        "ping" => reply(crate::ping()),
        "defaults" => reply(player::defaults(arg(a, "root")?, arg(a, "soundfont")?)),
        "list_songs" => reply(player::list_songs(state(), arg(a, "root")?)?),
        "search_lyrics" => reply(player::search_lyrics(state(), arg(a, "query")?, arg(a, "limit")?)),
        "prepare_soundfont" => reply(player::prepare_soundfont(state(), arg(a, "soundfont")?)?),
        "play_song" => reply(player::play_song(
            state(),
            app.clone(),
            arg(a, "root")?,
            arg(a, "folder")?,
            arg(a, "id")?,
            arg(a, "lyr")?,
            arg(a, "cur")?,
            arg(a, "soundfont")?,
            arg(a, "pitch")?,
            arg(a, "speed")?,
            arg(a, "mutedChannels")?,
            arg(a, "muteGuide")?,
        )?),
        "prepare_next" => reply(player::prepare_next(
            state(),
            app.clone(),
            arg(a, "root")?,
            arg(a, "folder")?,
            arg(a, "id")?,
            arg(a, "soundfont")?,
            arg(a, "pitch")?,
            arg(a, "speed")?,
            arg(a, "mutedChannels")?,
            arg(a, "muteGuide")?,
        )?),
        "set_live" => reply(player::set_live(
            state(),
            arg(a, "generation")?,
            arg(a, "pitch")?,
            arg(a, "mutedChannels")?,
            arg(a, "speed")?,
        )?),
        "cancel_next" => reply(player::cancel_next(state())?),
        "stop_song" => reply(player::stop_song(state())?),
        "fade_out" => reply(player::fade_out(state(), arg(a, "seconds")?)?),
        "set_transition" => reply(player::set_transition(state(), arg(a, "mode")?, arg(a, "crossfadeS")?)?),
        "set_eq" => reply(player::set_eq(state(), arg(a, "bands")?)?),
        "set_paused" => reply(player::set_paused(state(), arg(a, "paused")?)?),
        "set_loudness" => reply(player::set_loudness(state(), arg(a, "enabled")?)?),
        "set_volume" => reply(player::set_volume(state(), arg(a, "volume")?)?),
        "position" => reply(player::position(state())),
        "set_synth_fx" => {
            reply(player::set_synth_fx(state(), arg(a, "reverb")?, arg(a, "chorus")?, arg(a, "drumKit")?)?)
        }
        "list_drum_kits" => reply(player::list_drum_kits(state(), arg(a, "soundfont")?)?),
        "list_soundfonts" => reply(player::list_soundfonts(arg(a, "soundfont")?)?),
        "now_playing" => Ok(now_playing(app)),
        "take_ui_storage" => {
            // Handed over once: from then on Chrome keeps the settings itself.
            let path = data_dir(app)?.join("ui-storage.json");
            let storage = fs::read_to_string(&path).ok();
            let _ = fs::remove_file(&path);
            reply(storage)
        }
        _ => Err(format!("unknown command {cmd}")),
    }
}

fn answer(app: &AppHandle, outbox: &Outbox, id: Value, cmd: &str, args: &Value) {
    let message = match dispatch(app, cmd, args) {
        Ok(value) => {
            remember(app, cmd, args, &value);
            json!({ "id": id, "ok": value })
        }
        Err(error) => json!({ "id": id, "err": error }),
    };
    let _ = outbox.send(message.to_string());
}

/// Another web page must not be able to drive the player or read the room's
/// token, and browsers always say truthfully which page is asking.
fn allowed(origin: Option<&str>, port: u16) -> bool {
    origin.is_some_and(|origin| {
        origin == format!("http://localhost:{port}") || (cfg!(debug_assertions) && origin == "http://localhost:1420")
    })
}

fn serve_page(app: AppHandle, stream: TcpStream, page: u64, pages: Pages, port: u16) {
    let _ = stream.set_nodelay(true);
    let Ok(writing) = stream.try_clone() else { return };
    #[allow(clippy::result_large_err)]
    let check = |request: &Request, response: Response| {
        let origin = request.headers().get("origin").and_then(|value| value.to_str().ok());
        if allowed(origin, port) {
            Ok(response)
        } else {
            let mut refusal = ErrorResponse::new(None);
            *refusal.status_mut() = tungstenite::http::StatusCode::FORBIDDEN;
            Err(refusal)
        }
    };
    let Ok(mut reading) = tungstenite::accept_hdr(stream, check) else { return };

    let (outbox, messages) = mpsc::channel::<String>();
    pages.lock().unwrap_or_else(|e| e.into_inner()).insert(page, outbox.clone());
    thread::spawn(move || {
        let mut socket = WebSocket::from_raw_socket(writing, Role::Server, None);
        for message in messages {
            if socket.send(Message::text(message)).is_err() {
                break;
            }
        }
    });

    while let Ok(message) = reading.read() {
        let Message::Text(text) = message else {
            if message.is_close() {
                break;
            }
            continue;
        };
        let Ok(call) = serde_json::from_str::<Value>(&text) else { continue };
        let id = call.get("id").cloned().unwrap_or(Value::Null);
        let cmd = call.get("cmd").and_then(Value::as_str).unwrap_or_default().to_owned();
        let args = call.get("args").cloned().unwrap_or(Value::Null);
        if SLOW.contains(&cmd.as_str()) {
            let (app, outbox) = (app.clone(), outbox.clone());
            thread::spawn(move || answer(&app, &outbox, id, &cmd, &args));
        } else {
            answer(&app, &outbox, id, &cmd, &args);
        }
    }
    pages.lock().unwrap_or_else(|e| e.into_inner()).remove(&page);
}

/// Waits for the copy of the app that is closing to let go of its ports.
pub fn wait_for_ports(port: u16) {
    for _ in 0..100 {
        if TcpListener::bind(("127.0.0.1", port)).is_ok() && TcpListener::bind(("127.0.0.1", port + 1)).is_ok() {
            return;
        }
        thread::sleep(std::time::Duration::from_millis(100));
    }
}

/// Starts answering the pages served from `port`, on the port after it.
pub fn start(app: &AppHandle, port: u16) -> Result<(), String> {
    let listener = TcpListener::bind(("127.0.0.1", port + 1)).map_err(|error| error.to_string())?;
    let pages: Pages = Arc::default();
    for name in EVENTS {
        let pages = pages.clone();
        let handle = app.clone();
        app.listen_any(name, move |event| {
            let payload: Value = serde_json::from_str(event.payload()).unwrap_or(Value::Null);
            if name == "deck-switched" {
                let web = handle.state::<Web>();
                let mut now = web.0.lock().unwrap_or_else(|e| e.into_inner());
                now.info = payload.get("now_playing").cloned().filter(|info| !info.is_null());
                now.song = std::mem::take(&mut now.prepared);
                now.paused = false;
            }
            let message = json!({ "event": name, "payload": payload }).to_string();
            for outbox in pages.lock().unwrap_or_else(|e| e.into_inner()).values() {
                let _ = outbox.send(message.clone());
            }
        });
    }
    let app = app.clone();
    thread::spawn(move || {
        for (page, stream) in listener.incoming().flatten().enumerate() {
            let (app, pages) = (app.clone(), pages.clone());
            thread::spawn(move || serve_page(app, stream, page as u64, pages, port));
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_pages_this_app_serves_may_connect() {
        assert!(allowed(Some("http://localhost:9527"), 9527));
        for other in [None, Some("null"), Some("https://evil.example"), Some("http://localhost:9527.evil.example"), Some("http://localhost:8000")] {
            assert!(!allowed(other, 9527), "{other:?}");
        }
    }

    /// The UI calls these by name; one missing here would fail only in Chrome.
    #[test]
    fn every_player_command_is_answered() {
        let lib = include_str!("lib.rs");
        let this = include_str!("web.rs");
        let handlers = lib
            .split_once("generate_handler![")
            .and_then(|(_, rest)| rest.split_once(']'))
            .expect("handler list")
            .0;
        for name in handlers.split(',').map(str::trim).filter_map(|path| path.strip_prefix("player::")) {
            assert!(this.contains(&format!("\"{name}\" =>")), "{name} is not answered");
        }
    }

    #[test]
    fn missing_optional_arguments_are_none() {
        assert_eq!(arg::<Option<f64>>(&json!({}), "speed"), Ok(None));
        assert!(arg::<String>(&json!({}), "root").is_err());
    }
}
