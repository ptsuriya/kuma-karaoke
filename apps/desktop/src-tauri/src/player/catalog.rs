//! Song catalog scanning and cache.

use std::{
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
    root.join(".kuma_catalog.json")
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

/// Scans one `SONG/<folder>` directory and reads each song's `.lyr` header
/// for title/artist. This is the expensive part `list_songs` caches.
fn scan_folder(root: &Path, folder: &str, dir: &Path) -> Vec<SongEntry> {
    let Ok(files) = fs::read_dir(dir) else {
        return Vec::new();
    };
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
        let Ok(lyr) = fs::read(song_path(root, "LYRICS", folder, id, "lyr")) else {
            continue;
        };
        let mut header = lyr.split(|b| *b == b'\n').map(|line| {
            encoding_rs::WINDOWS_874
                .decode_without_bom_handling(line)
                .0
                .trim()
                .to_owned()
        });
        songs.push(SongEntry {
            folder: folder.to_owned(),
            id: id.to_owned(),
            title: header.next().unwrap_or_default(),
            artist: header.next().unwrap_or_default(),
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
            _ => scan_folder(&root, &name, &folder.path()),
        };
        songs.extend(entries.iter().cloned());
        fresh.insert(name, CachedFolder { modified, songs: entries });
    }
    write_catalog_cache(&root, &fresh);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_like_song_names_are_rejected() {
        assert!(safe_name("..").is_err());
        assert!(safe_name("a/b").is_err());
        assert!(safe_name("10015013").is_ok());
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
            let read = |kind, ext| song_path(&root, kind, &entry.folder, &entry.id, ext);
            let result = (|| -> Result<_, String> {
                let mid = fs::read(read("SONG", "mid")).map_err(|e| e.to_string())?;
                let lyr = fs::read(read("LYRICS", "lyr")).map_err(|e| e.to_string())?;
                let cur = fs::read(read("CURSOR", "cur")).map_err(|e| e.to_string())?;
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
