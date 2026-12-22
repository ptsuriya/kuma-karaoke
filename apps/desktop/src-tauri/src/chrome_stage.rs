//! Plays YouTube clips in the user's own Google Chrome, so key, EQ and vocal
//! cut work on the Mac (WebKit gives Web Audio silence for YouTube, ISSUES #7).
//!
//! This module only finds Chrome, starts it with its own profile and a
//! DevTools port, and stops it. The frontend (`ui/src/chromeStage.ts`) talks
//! to it over the DevTools Protocol and injects the same embed scripts the
//! Windows build runs in WebView2. See docs/PLAN-youtube-chrome.md.
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use tauri::{AppHandle, Manager, State};

/// The running Chrome and the DevTools URL it printed.
#[derive(Default)]
pub struct ChromeStage(Mutex<Option<(Child, String)>>);

impl ChromeStage {
    /// Ends Chrome when the app quits, so no stray window stays on the TV.
    pub fn shutdown(&self) {
        if let Ok(mut running) = self.0.lock() {
            if let Some((mut child, _)) = running.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

/// Where Chrome (or another Chromium browser) lives on this machine, first hit wins.
fn find_chrome() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if cfg!(target_os = "macos") {
        let apps = [
            "Google Chrome.app/Contents/MacOS/Google Chrome",
            "Chromium.app/Contents/MacOS/Chromium",
            "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        ];
        for root in ["/Applications".into(), home().join("Applications")] {
            for app in apps {
                candidates.push(Path::new(&root).join(app));
            }
        }
    } else if cfg!(target_os = "windows") {
        for base in ["C:\\Program Files", "C:\\Program Files (x86)"] {
            candidates.push(Path::new(base).join("Google\\Chrome\\Application\\chrome.exe"));
        }
    } else {
        candidates.push("/usr/bin/google-chrome".into());
        candidates.push("/usr/bin/chromium".into());
    }
    candidates.into_iter().find(|path| path.is_file())
}

fn home() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default()
}

/// The command-line flags for the stage browser.
///
/// `allowed_origin` is the app's own page: Chrome refuses DevTools websocket
/// connections from other origins, so no web page can drive this browser.
pub fn chrome_args(profile: &Path, allowed_origin: &str, url: &str) -> Vec<String> {
    vec![
        format!("--user-data-dir={}", profile.display()),
        "--remote-debugging-port=0".into(),
        format!("--remote-allow-origins={allowed_origin}"),
        "--no-first-run".into(),
        "--no-default-browser-check".into(),
        "--disable-session-crashed-bubble".into(),
        "--hide-crash-restore-bubble".into(),
        "--autoplay-policy=no-user-gesture-required".into(),
        "--disable-features=Translate,MediaRouter".into(),
        // Keep playing and drawing while hidden behind the app (the picture is mirrored into it).
        "--disable-backgrounding-occluded-windows".into(),
        "--disable-renderer-backgrounding".into(),
        "--disable-background-timer-throttling".into(),
        "--window-size=960,540".into(),
        format!("--app={url}"),
    ]
}

/// Reads `DevToolsActivePort`: the port on the first line, the browser's
/// websocket path on the second.
pub fn devtools_url(contents: &str) -> Option<String> {
    let mut lines = contents.lines();
    let port: u16 = lines.next()?.trim().parse().ok()?;
    let path = lines.next()?.trim();
    if !path.starts_with('/') {
        return None;
    }
    Some(format!("ws://127.0.0.1:{port}{path}"))
}

/// Starts Chrome (or returns the one already running) and gives back its
/// DevTools websocket URL.
#[tauri::command(async)]
pub fn chrome_stage_start(
    app: AppHandle,
    stage: State<'_, ChromeStage>,
    origin: String,
    url: String,
) -> Result<String, String> {
    let mut running = stage.0.lock().map_err(|error| error.to_string())?;
    if let Some((child, ws)) = running.as_mut() {
        if matches!(child.try_wait(), Ok(None)) {
            return Ok(ws.clone());
        }
    }
    *running = None;

    let chrome = find_chrome().ok_or("ไม่พบ Google Chrome ในเครื่อง")?;
    let profile = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("chrome-stage");
    fs::create_dir_all(&profile).map_err(|error| error.to_string())?;
    let port_file = profile.join("DevToolsActivePort");
    let _ = fs::remove_file(&port_file);

    let mut child = Command::new(&chrome)
        .args(chrome_args(&profile, &origin, &url))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("เปิด Chrome ไม่ได้: {error}"))?;

    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(15) {
        if let Ok(Some(status)) = child.try_wait() {
            return Err(format!("Chrome ปิดตัวทันที ({status})"));
        }
        if let Some(ws) = fs::read_to_string(&port_file).ok().as_deref().and_then(devtools_url) {
            *running = Some((child, ws.clone()));
            return Ok(ws);
        }
        thread::sleep(Duration::from_millis(100));
    }
    let _ = child.kill();
    Err("Chrome ไม่ตอบภายใน 15 วินาที".into())
}

/// Closes the stage Chrome.
/// Hides the stage Chrome as an application, or brings it back. Hidden, it
/// has no window anywhere; the page keeps drawing because the UI turns on
/// DevTools focus emulation.
#[tauri::command]
pub fn chrome_stage_hidden(stage: State<'_, ChromeStage>, hidden: bool) -> Result<(), String> {
    let running = stage.0.lock().map_err(|error| error.to_string())?;
    let Some((child, _)) = running.as_ref() else { return Ok(()) };
    set_hidden(child.id(), hidden);
    Ok(())
}

#[cfg(target_os = "macos")]
fn set_hidden(pid: u32, hidden: bool) {
    use objc2::{class, msg_send, runtime::AnyObject};
    // SAFETY: NSRunningApplication may be used from any thread, and a missing
    // process gives nil, which is checked.
    unsafe {
        let app: *mut AnyObject =
            msg_send![class!(NSRunningApplication), runningApplicationWithProcessIdentifier: pid as i32];
        if !app.is_null() {
            let _: bool = if hidden { msg_send![app, hide] } else { msg_send![app, unhide] };
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn set_hidden(_pid: u32, _hidden: bool) {}

#[tauri::command]
pub fn chrome_stage_stop(stage: State<'_, ChromeStage>) {
    stage.shutdown();
}

/// Whether Chrome is installed, for the settings toggle.
#[tauri::command]
pub fn chrome_stage_available() -> bool {
    find_chrome().is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_devtools_port_file() {
        assert_eq!(
            devtools_url("53211\n/devtools/browser/abc-123\n").as_deref(),
            Some("ws://127.0.0.1:53211/devtools/browser/abc-123")
        );
        assert_eq!(devtools_url("not-a-port\n/x"), None);
        assert_eq!(devtools_url("9222\n"), None);
    }

    #[test]
    fn flags_pin_the_profile_origin_and_page() {
        let args = chrome_args(Path::new("/tmp/p"), "http://localhost:9527", "https://example.test/s.html");
        assert!(args.contains(&"--user-data-dir=/tmp/p".to_owned()));
        assert!(args.contains(&"--remote-allow-origins=http://localhost:9527".to_owned()));
        assert!(args.contains(&"--app=https://example.test/s.html".to_owned()));
        assert!(args.contains(&"--remote-debugging-port=0".to_owned()));
    }
}
