//! KUMA Karaoke Studio desktop host.
//!
//! The `main` window is the host console. With a TV connected as a second
//! screen, `open_stage_window` adds a `stage` window that shows only what
//! the audience sees (`?view=stage`, docs/PLAN-gaps.md G1); closing it puts
//! the stage back into the main window.

mod chrome_stage;
mod player;
mod web;

use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

// Runs inside every frame, including the cross-origin YouTube embed iframe,
// where it installs the vocal-cut / EQ Web Audio graph (docs/adr/0006).
// The guard keeps the pitch library out of every other frame.
const INIT_SCRIPT: &str = concat!(
    "(() => {\nif (window === window.top || !/(^|\\.)youtube(-nocookie)?\\.com$/.test(location.hostname)) return;\n",
    // First, so the processors below register here rather than need an AudioWorklet module,
    // which YouTube's CSP refuses (see worklet-shim.js).
    include_str!("../worklet-shim.js"),
    "\n",
    include_str!("../vendor/signalsmith-stretch.js"),
    "\n",
    include_str!("../youtube-embed.js"),
    "\n})();",
);

/// Keeps the Mac and its screens awake while the app runs, so a party never
/// stops because the display slept or the machine idled. `caffeinate -w`
/// ends by itself when this process exits.
fn keep_awake() {
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("/usr/bin/caffeinate")
            .args(["-d", "-i", "-m", "-w", &std::process::id().to_string()])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
    }
}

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

/// The port the frontend is served from. `KUMA_PORT` lets a second copy run
/// beside the first, for testing.
fn ui_port() -> u16 {
    #[cfg(debug_assertions)]
    let port = 1420;
    #[cfg(not(debug_assertions))]
    let port = std::env::var("KUMA_PORT").ok().and_then(|port| port.parse().ok()).unwrap_or(LOCALHOST_PORT);
    port
}

/// The origin the frontend is served from, the same for every window so the
/// YouTube embed's origin check passes in the stage window too.
fn app_url() -> String {
    format!("http://localhost:{}", ui_port())
}

const STAGE_LABEL: &str = "stage";

/// A monitor's area in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Screen {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

impl From<&tauri::Monitor> for Screen {
    fn from(monitor: &tauri::Monitor) -> Self {
        Self {
            x: monitor.position().x,
            y: monitor.position().y,
            width: monitor.size().width,
            height: monitor.size().height,
        }
    }
}

/// The screen for the stage window: the largest one other than the host's.
/// With an unknown host screen the first one counts as the host's. None when
/// there is no other screen, and the stage then opens as a plain window.
fn stage_screen(screens: &[Screen], host: Option<Screen>) -> Option<Screen> {
    let host = host.or_else(|| screens.first().copied())?;
    screens
        .iter()
        .copied()
        .filter(|screen| (screen.x, screen.y) != (host.x, host.y))
        .max_by_key(|screen| u64::from(screen.width) * u64::from(screen.height))
}

/// Lays the stage window over a whole screen: no frame, above the menu bar,
/// and always there. Not macOS fullscreen, which would give it a Space of its
/// own: Chrome's fullscreen clip has one on the same screen, and when that
/// ends macOS shows the desktop Space, where this window is waiting.
#[cfg(target_os = "macos")]
fn cover_screen(window: &tauri::WebviewWindow, screen: Screen) {
    use objc2::{encode::{Encode, Encoding}, msg_send, runtime::AnyObject};

    /// NSRect.
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Rect {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    }
    // SAFETY: laid out like NSRect, four doubles in two nested structs.
    unsafe impl Encode for Rect {
        const ENCODING: Encoding = Encoding::Struct(
            "CGRect",
            &[
                Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]),
                Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING]),
            ],
        );
    }

    let _ = window.set_decorations(false);
    let target = window.clone();
    let _ = window.run_on_main_thread(move || {
        // NSStatusWindowLevel, one above the menu bar.
        const LEVEL: isize = 25;
        // Stationary | IgnoresCycle | FullScreenNone.
        const BEHAVIOR: usize = (1 << 4) | (1 << 6) | (1 << 9);
        let monitors = target.available_monitors().unwrap_or_default();
        let Some(monitor) = monitors.iter().find(|monitor| Screen::from(*monitor) == screen) else { return };
        // The main screen's top left is the origin of Tauri's coordinates.
        let main_height = monitors
            .iter()
            .find(|monitor| (monitor.position().x, monitor.position().y) == (0, 0))
            .map_or(0.0, |main| f64::from(main.size().height) / main.scale_factor());
        let scale = monitor.scale_factor();
        let height = f64::from(screen.height) / scale;
        // Set in one go, and counted from the bottom as macOS does: moving first
        // and sizing after makes the window grow upwards, off the screen.
        let frame = Rect {
            x: f64::from(screen.x) / scale,
            y: main_height - f64::from(screen.y) / scale - height,
            width: f64::from(screen.width) / scale,
            height,
        };
        if let Ok(pointer) = target.ns_window() {
            let ns_window = pointer.cast::<AnyObject>();
            // SAFETY: on the main thread, and `target` keeps the NSWindow alive.
            unsafe {
                let _: () = msg_send![ns_window, setLevel: LEVEL];
                let _: () = msg_send![ns_window, setCollectionBehavior: BEHAVIOR];
                let _: () = msg_send![ns_window, setHasShadow: false];
                let _: () = msg_send![ns_window, setFrame: frame, display: true];
            }
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn cover_screen(window: &tauri::WebviewWindow, screen: Screen) {
    let _ = window.set_position(tauri::PhysicalPosition::new(screen.x, screen.y));
    let _ = window.set_fullscreen(true);
}

/// Opens (or focuses) the stage window. Returns true when it is fullscreen
/// on a second screen, false when it opened as a plain window.
// Async: on Windows, creating a window from a synchronous command deadlocks.
#[tauri::command]
async fn open_stage_window(app: tauri::AppHandle) -> Result<bool, String> {
    if let Some(window) = app.get_webview_window(STAGE_LABEL) {
        let _ = window.set_focus();
        let covering = !window.is_decorated().unwrap_or(true);
        return Ok(covering || window.is_fullscreen().unwrap_or(false));
    }
    let url = format!("{}/?view=stage", app_url())
        .parse()
        .map_err(|error| format!("{error}"))?;
    let window = WebviewWindowBuilder::new(&app, STAGE_LABEL, WebviewUrl::External(url))
        .title("KUMA Karaoke — จอทีวี")
        .inner_size(1280.0, 720.0)
        .visible(false)
        .initialization_script_for_all_frames(INIT_SCRIPT)
        // Keep polling guests and timing lyrics while covered or the screen is locked.
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .build()
        .map_err(|error| error.to_string())?;
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            let _ = handle.emit("stage-closed", ());
        }
    });

    let screens: Vec<Screen> = app
        .available_monitors()
        .map(|monitors| monitors.iter().map(Screen::from).collect())
        .unwrap_or_default();
    let host = app
        .get_webview_window("main")
        .and_then(|main| main.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())
        .map(|monitor| Screen::from(&monitor));
    let target = stage_screen(&screens, host);
    if let Some(screen) = target {
        cover_screen(&window, screen);
    }
    window.show().map_err(|error| error.to_string())?;
    Ok(target.is_some())
}

#[tauri::command]
async fn close_stage_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(STAGE_LABEL) {
        window.destroy().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .manage(player::Player::default())
        .manage(chrome_stage::ChromeStage::default())
        .manage(web::Web::default());

    #[cfg(not(debug_assertions))]
    {
        web::wait_for_ports(ui_port());
        builder = builder.plugin(tauri_plugin_localhost::Builder::new(ui_port()).build());
    }

    builder
        .setup(|app| {
            keep_awake();
            #[cfg(target_os = "macos")]
            if std::env::var_os("KUMA_HIDDEN").is_some() {
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }
            let in_browser = web::enabled(app.handle());
            // Behind the browser this window only says so and offers the way back.
            let (url, size) = if in_browser {
                web::start(app.handle(), ui_port())?;
                if std::env::var_os("KUMA_HIDDEN").is_none() {
                    let _ = web::open_web_ui();
                }
                (format!("{}/?view=engine", app_url()), (460.0, 340.0))
            } else {
                (app_url(), (1280.0, 800.0))
            };
            let main = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse().expect("valid url")))
                .title("KUMA Karaoke")
                .inner_size(size.0, size.1)
                .visible(std::env::var_os("KUMA_HIDDEN").is_none())
                .initialization_script_for_all_frames(INIT_SCRIPT)
        // Keep polling guests and timing lyrics while covered or the screen is locked.
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
                .build()?;
            // The stage window must not outlive the console that drives it.
            let handle = app.handle().clone();
            main.on_window_event(move |event| {
                // The music plays from here: closing the little window only puts it away.
                if in_browser && let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    if let Some(main) = handle.get_webview_window("main") {
                        let _ = main.hide();
                    }
                }
                if matches!(event, WindowEvent::Destroyed) {
                    if let Some(stage) = handle.get_webview_window(STAGE_LABEL) {
                        let _ = stage.destroy();
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ping,
            open_stage_window,
            close_stage_window,
            player::defaults,
            player::list_songs,
            player::prepare_soundfont,
            player::play_song,
            player::prepare_next,
            player::fade_out,
            player::set_transition,
            player::set_eq,
            player::set_live,
            player::set_synth_fx,
            player::list_drum_kits,
            player::list_soundfonts,
            player::search_lyrics,
            player::cancel_next,
            player::set_paused,
            player::set_volume,
            player::set_loudness,
            player::stop_song,
            player::position,
            chrome_stage::chrome_stage_start,
            chrome_stage::chrome_stage_stop,
            chrome_stage::chrome_stage_available,
            chrome_stage::chrome_stage_hidden,
            web::set_web_mode,
            web::open_web_ui
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.show();
                }
                return;
            }
            if let tauri::RunEvent::Exit = event {
                app.state::<chrome_stage::ChromeStage>().shutdown();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{Screen, ping, stage_screen};

    fn screen(x: i32, y: i32, width: u32, height: u32) -> Screen {
        Screen { x, y, width, height }
    }

    #[test]
    fn stage_goes_to_the_screen_that_is_not_the_hosts() {
        let laptop = screen(0, 0, 1920, 1080);
        let tv = screen(1920, 0, 3840, 2160);
        assert_eq!(stage_screen(&[laptop, tv], Some(laptop)), Some(tv));
        // The console was moved onto the TV: the stage takes the laptop.
        assert_eq!(stage_screen(&[laptop, tv], Some(tv)), Some(laptop));
        // A screen left of the primary one has a negative position.
        let left = screen(-1280, 0, 1280, 720);
        assert_eq!(stage_screen(&[laptop, left], Some(laptop)), Some(left));
    }

    #[test]
    fn stage_prefers_the_largest_other_screen() {
        let laptop = screen(0, 0, 1920, 1080);
        let small = screen(1920, 0, 1024, 768);
        let tv = screen(-3840, 0, 3840, 2160);
        assert_eq!(stage_screen(&[laptop, small, tv], Some(laptop)), Some(tv));
    }

    #[test]
    fn one_screen_means_a_plain_window() {
        let laptop = screen(0, 0, 1920, 1080);
        assert_eq!(stage_screen(&[laptop], Some(laptop)), None);
        assert_eq!(stage_screen(&[laptop], None), None);
        assert_eq!(stage_screen(&[], None), None);
        // Unknown host screen: the first one is taken as the host's.
        let tv = screen(1920, 0, 3840, 2160);
        assert_eq!(stage_screen(&[laptop, tv], None), Some(tv));
    }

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
