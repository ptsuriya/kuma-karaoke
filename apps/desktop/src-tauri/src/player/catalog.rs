//! Song catalog scanning and cache.

use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    time::SystemTime,
};

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone)]
pub struct SongEntry {
    pub folder: String,
    pub id: String,
    pub title: String,
    pub artist: String,
    /// Actual on-disk `.lyr` file name for this song (may differ in letter
    /// case from `id`), so `play_song` can read it on a case-sensitive disk.
    pub lyr: String,
    /// Actual on-disk `.cur` file name for this song.
    pub cur: String,
    /// Whether this song's .mid/.lyr/.cur actually parse together. A
    /// multi-year, multi-source library has a real fraction of songs with
    /// missing or mismatched companion files; the UI uses this to hide
    /// them from search instead of letting the user discover it by hitting
    /// play and getting an error.
    pub playable: bool,
}

/// One `SONG/<folder>` directory's entries, plus the mtime they were read at
/// (so `list_songs` can tell, on a later call, whether the folder changed).
#[derive(Serialize, Deserialize, Clone)]
struct CachedFolder {
    modified: SystemTime,
    songs: Vec<SongEntry>,
}

/// On-disk cache of `list_songs`'s scan, keyed by SONG subfolder name. Each
/// entry is only reused while its folder's mtime still matches, so an added,
/// removed or edited song file is picked up on the next call; folders that
/// no longer exist are dropped when the cache is rewritten.
type CatalogCache = std::collections::HashMap<String, CachedFolder>;

fn catalog_cache_path(root: &Path) -> PathBuf {
    root.join(".kuma_catalog.v3.json")
}

fn read_catalog_cache(root: &Path) -> CatalogCache {
    fs::read(catalog_cache_path(root))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write_catalog_cache(root: &Path, cache: &CatalogCache) {
    if let Ok(bytes) = serde_json::to_vec(cache) {
        let _ = fs::write(catalog_cache_path(root), bytes);
    }
}

/// Lists one `LYRICS/<folder>` or `CURSOR/<folder>` directory once, mapping
/// each file's lowercased stem to its actual on-disk name. Companion files can
/// differ from their `.mid` only in letter case, which an exact-case path fails
/// to read on a case-sensitive filesystem.
fn companion_names(dir: &Path, ext: &str) -> HashMap<String, String> {
    let mut names = HashMap::new();
    let Ok(files) = fs::read_dir(dir) else {
        return names;
    };
    for file in files.flatten() {
        let path = file.path();
        let matches_ext = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case(ext));
        if !matches_ext {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        names.entry(stem.to_lowercase()).or_insert_with(|| name.to_owned());
    }
    names
}

/// Scans one `SONG/<folder>` directory and reads each song's `.lyr` header
/// for title/artist. This is the expensive part `list_songs` caches.
fn scan_folder(root: &Path, folder: &str, dir: &Path) -> Vec<SongEntry> {
    let Ok(files) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let lyrics_dir = root.join("LYRICS").join(folder);
    let cursor_dir = root.join("CURSOR").join(folder);
    let lyrics = companion_names(&lyrics_dir, "lyr");
    let cursors = companion_names(&cursor_dir, "cur");
    let mut songs = Vec::new();
    for file in files.flatten() {
        let path = file.path();
        let is_mid = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("mid"));
        let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if !is_mid {
            continue;
        }
        let key = id.to_lowercase();
        let Some(lyr_name) = lyrics.get(&key) else {
            continue;
        };
        let Ok(lyr) = fs::read(lyrics_dir.join(lyr_name)) else {
            continue;
        };
        let mut header = lyr.split(|b| *b == b'\n').map(|line| {
            encoding_rs::WINDOWS_874
                .decode_without_bom_handling(line)
                .0
                .trim()
                .to_owned()
        });
        let cur_name = cursors.get(&key).cloned().unwrap_or_else(|| format!("{id}.cur"));
        let playable = fs::read(&path)
            .and_then(|mid| {
                fs::read(cursor_dir.join(&cur_name)).map(|cur| (mid, cur))
            })
            .is_ok_and(|(mid, cur)| kuma_midi::load_ncn(&mid, &lyr, &cur).is_ok());
        songs.push(SongEntry {
            folder: folder.to_owned(),
            id: id.to_owned(),
            title: header.next().unwrap_or_default(),
            artist: header.next().unwrap_or_default(),
            lyr: lyr_name.clone(),
            cur: cur_name,
            playable,
        });
    }
    songs
}

pub fn list_songs_inner(root: String) -> Result<Vec<SongEntry>, String> {
    let root = PathBuf::from(root);
    let folders = fs::read_dir(root.join("SONG"))
        .map_err(|e| format!("cannot read the SONG folder: {e}"))?;
    let mut cache = read_catalog_cache(&root);
    let mut fresh = CatalogCache::new();
    let mut songs = Vec::new();
    // Rewriting the cache file costs a full (de)serialize of every song in
    // the library: skip it unless a folder was actually rescanned or
    // dropped, so a click that finds nothing changed stays cheap.
    let mut changed = false;
    for folder in folders.flatten() {
        let Ok(metadata) = folder.metadata() else {
            continue;
        };
        let Ok(modified) = metadata.modified() else {
            continue;
        };
        let name = folder.file_name().to_string_lossy().into_owned();
        let entries = match cache.remove(&name) {
            Some(cached) if cached.modified == modified => cached.songs,
            _ => {
                changed = true;
                scan_folder(&root, &name, &folder.path())
            }
        };
        songs.extend(entries.iter().cloned());
        fresh.insert(name, CachedFolder { modified, songs: entries });
    }
    // Any folder left in `cache` no longer exists on disk; dropping it is
    // also a change worth persisting.
    if changed || !cache.is_empty() {
        write_catalog_cache(&root, &fresh);
    }
    songs.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(songs)
}

pub fn safe_name(name: &str) -> Result<&str, String> {
    if name.is_empty() || name.contains(['/', '\\', ':']) || name.contains("..") {
        return Err("invalid song name".into());
    }
    Ok(name)
}

pub fn song_path(root: &Path, kind: &str, folder: &str, id: &str, ext: &str) -> PathBuf {
    root.join(kind).join(folder).join(format!("{id}.{ext}"))
}

/// Path to a companion file given its actual on-disk name (from `SongEntry`).
pub fn companion_path(root: &Path, kind: &str, folder: &str, name: &str) -> Result<PathBuf, String> {
    Ok(root.join(kind).join(safe_name(folder)?).join(safe_name(name)?))
}

/// Case-insensitive fallback lookup for a companion file by song id, used only
/// when a caller does not supply the stored on-disk name (e.g. an old persisted
/// queue).
pub fn resolve_companion(
    root: &Path,
    kind: &str,
    ext: &str,
    folder: &str,
    id: &str,
) -> Option<String> {
    companion_names(&root.join(kind).join(folder), ext)
        .get(&id.to_lowercase())
        .cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_like_song_names_are_rejected() {
        assert!(safe_name("..").is_err());
        assert!(safe_name("a/b").is_err());
        assert!(safe_name("10015013").is_ok());
    }

    /// Companion files can differ from their `.mid` only in letter case. On a
    /// case-sensitive disk an exact-case `{id}.lyr` path misses them, so the
    /// catalog must record the actual on-disk names returned by `fs::read_dir`.
    #[test]
    fn mixed_case_companions_are_listed_and_resolved() {
        let root = std::env::temp_dir().join(format!(
            "kuma-ncn-mixedcase-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let dirs = ["SONG", "LYRICS", "CURSOR"];
        for d in dirs {
            fs::create_dir_all(root.join(d).join("001")).unwrap();
        }
        fs::write(root.join("SONG").join("001").join("X.MID"), [0u8]).unwrap();
        fs::write(root.join("LYRICS").join("001").join("x.Lyr"), "Title\nArtist\n").unwrap();
        fs::write(root.join("CURSOR").join("001").join("X.CUR"), [0u8, 2]).unwrap();

        let songs = list_songs_inner(root.to_string_lossy().into_owned()).unwrap();
        let entry = songs.iter().find(|s| s.id == "X").expect("song listed");

        assert_eq!(entry.lyr, "x.Lyr");
        assert_eq!(entry.cur, "X.CUR");
        // This fixture's .mid is not real MIDI data, so it must be flagged
        // unplayable rather than crash or get skipped from the catalog.
        assert!(!entry.playable);

        assert!(
            companion_path(&root, "LYRICS", &entry.folder, &entry.lyr)
                .unwrap()
                .exists()
        );
        assert!(
            companion_path(&root, "CURSOR", &entry.folder, &entry.cur)
                .unwrap()
                .exists()
        );

        fs::remove_dir_all(&root).ok();
    }

    /// Local check with real files: set KUMA_NCN_ROOT, then `cargo test -p
    /// kuma-desktop -- --ignored --nocapture real_songs_parse`. Parses every
    /// song in the library (no audio, so this stays fast even over the full
    /// ~71k-song corpus) and tallies failures by error message, since a
    /// multi-year, multi-tagger library has far more header variation than
    /// any small fixture can cover - this is a survey, not an assertion that
    /// every single file must parse.
    #[test]
    #[ignore]
    fn real_songs_parse() {
        let root = std::env::var("KUMA_NCN_ROOT").unwrap();
        let started = std::time::Instant::now();
        let songs = list_songs_inner(root.clone()).unwrap();
        println!("list_songs: {:?} for {} songs", started.elapsed(), songs.len());
        let root = PathBuf::from(root);
        let mut failures: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
        let mut ok = 0;
        for entry in &songs {
            let result = (|| -> Result<_, String> {
                let mid =
                    fs::read(song_path(&root, "SONG", &entry.folder, &entry.id, "mid"))
                        .map_err(|e| e.to_string())?;
                let lyr = fs::read(companion_path(&root, "LYRICS", &entry.folder, &entry.lyr)?)
                    .map_err(|e| e.to_string())?;
                let cur = fs::read(companion_path(&root, "CURSOR", &entry.folder, &entry.cur)?)
                    .map_err(|e| e.to_string())?;
                kuma_midi::load_ncn(&mid, &lyr, &cur).map_err(|e| e.to_string())
            })();
            match result {
                Ok(_) => ok += 1,
                Err(message) => *failures.entry(message).or_insert(0) += 1,
            }
        }
        println!("parsed {ok} / {} songs", songs.len());
        let mut failures: Vec<_> = failures.into_iter().collect();
        failures.sort_by_key(|(_, count)| std::cmp::Reverse(*count));
        for (message, count) in failures.iter().take(20) {
            println!("{count:>6}  {message}");
        }
        // One-off diagnostic: bucket the "cursor file has A values, but
        // lyrics require B" failures by delta (B - A), to see whether most
        // are "missing exactly the final value" (delta 1, likely a real bug
        // still worth fixing) versus a genuinely different sub-format
        // (larger deltas).
        let mut by_delta: std::collections::HashMap<i64, usize> = std::collections::HashMap::new();
        let mut other = 0usize;
        for (message, count) in &failures {
            if let Some(rest) = message.strip_prefix("invalid NCN data: cursor file has ") {
                let mut parts = rest.split(" values, but lyrics require ");
                match (parts.next().and_then(|a| a.parse::<i64>().ok()), parts.next().and_then(|b| b.parse::<i64>().ok())) {
                    (Some(a), Some(b)) => *by_delta.entry(b - a).or_insert(0) += count,
                    _ => other += count,
                }
            } else {
                other += count;
            }
        }
        let mut by_delta: Vec<_> = by_delta.into_iter().collect();
        by_delta.sort_by_key(|(delta, _)| *delta);
        println!("--- cursor-shortfall failures by delta (required - available) ---");
        for (delta, count) in &by_delta {
            println!("delta {delta:>4}: {count:>6} songs");
        }
        println!("other failure kinds: {other}");
    }
}
