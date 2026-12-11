//! Song catalog scanning and cache.

use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
    time::SystemTime,
};

use serde::{Deserialize, Serialize};

/// A song stored as a `.mid` plus its companion `.lyr` and `.cur` files.
pub(crate) const FORMAT_NCN: &str = "ncn";
/// A song stored as a single `.emk` container file.
pub(crate) const FORMAT_EMK: &str = "emk";

#[derive(Serialize, Deserialize, Clone)]
pub struct SongEntry {
    pub folder: String,
    pub id: String,
    pub title: String,
    pub artist: String,
    /// Actual on-disk `.mid` file name for this song, or the `.emk` file name
    /// when the song comes from a container.
    pub mid: String,
    /// Actual on-disk `.lyr` file name for this song (may differ in letter
    /// case from `id`), so `play_song` can read it on a case-sensitive disk.
    /// Empty for a container song, which carries its own lyrics.
    pub lyr: String,
    /// Actual on-disk `.cur` file name for this song. Empty for a container
    /// song, which carries its own cursor.
    pub cur: String,
    /// Where the song comes from: `"ncn"` or `"emk"`.
    pub format: String,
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
    // v6: partly timed credit lines no longer make a song unplayable, so every
    // `playable` flag cached by v5 has to be worked out again.
    root.join(".kuma_catalog.v6.json")
}

/// Per-song loudness measurements (see `loudness.rs`), kept beside the
/// catalog cache so a song is measured once per library.
pub(crate) fn loudness_cache_path(root: &Path) -> PathBuf {
    root.join(".kuma_loudness.v1.json")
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
        names
            .entry(stem.to_lowercase())
            .or_insert_with(|| name.to_owned());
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
        let Some(mid_name) = path.file_name().and_then(|s| s.to_str()) else {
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
        let cur_name = cursors
            .get(&key)
            .cloned()
            .unwrap_or_else(|| format!("{id}.cur"));
        let playable = fs::read(&path)
            .and_then(|mid| fs::read(cursor_dir.join(&cur_name)).map(|cur| (mid, cur)))
            .is_ok_and(|(mid, cur)| kuma_midi::load_ncn(&mid, &lyr, &cur).is_ok());
        songs.push(SongEntry {
            folder: folder.to_owned(),
            id: id.to_owned(),
            title: header.next().unwrap_or_default(),
            artist: header.next().unwrap_or_default(),
            mid: mid_name.to_owned(),
            lyr: lyr_name.clone(),
            cur: cur_name,
            format: FORMAT_NCN.to_owned(),
            playable,
        });
    }
    songs
}

/// Scans one `EMK/<folder>` directory. A container file carries its own
/// `.mid`/`.lyr`/`.cur`, so there are no companion files to resolve; the title
/// and artist come from the container's own `SONG_INFO` part. A file that
/// cannot be decoded is still listed, flagged unplayable, exactly like an NCN
/// song whose companion files do not line up.
fn scan_emk_folder(folder: &str, dir: &Path) -> Vec<SongEntry> {
    let mut songs = Vec::new();
    let Ok(files) = fs::read_dir(dir) else {
        return songs;
    };
    for file in files.flatten() {
        let path = file.path();
        let is_emk = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("emk"));
        if !is_emk {
            continue;
        }
        let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let (title, artist, playable) = match fs::read(&path)
            .map(|bytes| kuma_midi::decode_emk(&bytes))
        {
            Ok(Ok(parts)) => {
                let info = parts
                    .song_info
                    .as_deref()
                    .map(kuma_midi::parse_song_info)
                    .unwrap_or_default();
                let playable =
                    kuma_midi::load_ncn(&parts.midi, &parts.lyrics, &parts.cursor).is_ok();
                (info.title, info.artist, playable)
            }
            _ => (String::new(), String::new(), false),
        };
        songs.push(SongEntry {
            folder: folder.to_owned(),
            id: id.to_owned(),
            title,
            artist,
            mid: name.to_owned(),
            lyr: String::new(),
            cur: String::new(),
            format: FORMAT_EMK.to_owned(),
            playable,
        });
    }
    songs
}

pub fn list_songs_inner(root: String) -> Result<Vec<SongEntry>, String> {
    let root = PathBuf::from(root);
    let mut cache = read_catalog_cache(&root);
    let mut fresh = CatalogCache::new();
    let mut songs: Vec<SongEntry> = Vec::new();
    // A library can hold the same song twice, once as an NCN triplet and once
    // as an EMK container. The triplet is scanned first and wins, so every
    // `folder/id` is listed exactly once.
    let mut listed: HashSet<(String, String)> = HashSet::new();
    // Rewriting the cache file costs a full (de)serialize of every song in
    // the library: skip it unless a folder was actually rescanned or
    // dropped, so a click that finds nothing changed stays cheap.
    let mut changed = false;
    let mut found_a_library = false;

    // Every folder in listing order; `songs` is `None` until it is scanned.
    let mut folders: Vec<FolderScan> = Vec::new();
    for (format, dir_name) in [(FORMAT_NCN, "SONG"), (FORMAT_EMK, "EMK")] {
        let Ok(entries) = fs::read_dir(root.join(dir_name)) else {
            continue;
        };
        found_a_library = true;
        for folder in entries.flatten() {
            let Ok(metadata) = folder.metadata() else {
                continue;
            };
            let Ok(modified) = metadata.modified() else {
                continue;
            };
            let name = folder.file_name().to_string_lossy().into_owned();
            // NCN and EMK folders are cached separately: their entries differ,
            // and a folder of one kind must not shadow the other.
            let key = format!("{format}:{name}");
            let songs = match cache.remove(&key) {
                Some(cached) if cached.modified == modified => Some(cached.songs),
                _ => None,
            };
            folders.push(FolderScan {
                format,
                name,
                path: folder.path(),
                modified,
                key,
                songs,
            });
        }
    }
    if !found_a_library {
        return Err("cannot read the SONG or EMK folder".into());
    }
    changed |= scan_in_parallel(&root, &mut folders);
    for folder in folders {
        let entries = folder.songs.unwrap_or_default();
        for entry in &entries {
            if listed.insert((entry.folder.clone(), entry.id.clone())) {
                songs.push(entry.clone());
            }
        }
        fresh.insert(
            folder.key,
            CachedFolder {
                modified: folder.modified,
                songs: entries,
            },
        );
    }
    // Any folder left in `cache` no longer exists on disk; dropping it is
    // also a change worth persisting.
    if changed || !cache.is_empty() {
        write_catalog_cache(&root, &fresh);
    }
    songs.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(songs)
}

/// One song folder of the library, with its songs once known.
struct FolderScan {
    format: &'static str,
    name: String,
    path: PathBuf,
    modified: SystemTime,
    key: String,
    songs: Option<Vec<SongEntry>>,
}

/// Scans every folder the cache could not answer for, one folder per core at
/// a time: a first scan parses every song in the library (77,000 in the event
/// library), which takes minutes on one core. Returns whether any folder was
/// scanned. Folders keep their order, so the result does not depend on timing.
fn scan_in_parallel(root: &Path, folders: &mut [FolderScan]) -> bool {
    let pending: Vec<usize> = (0..folders.len())
        .filter(|&index| folders[index].songs.is_none())
        .collect();
    if pending.is_empty() {
        return false;
    }
    let workers = thread::available_parallelism()
        .map_or(4, |count| count.get())
        .min(pending.len());
    let next = AtomicUsize::new(0);
    let results: Mutex<Vec<(usize, Vec<SongEntry>)>> = Mutex::new(Vec::new());
    let shared: &[FolderScan] = folders;
    thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                loop {
                    let Some(&index) = pending.get(next.fetch_add(1, Ordering::Relaxed)) else {
                        break;
                    };
                    let folder = &shared[index];
                    let songs = if folder.format == FORMAT_EMK {
                        scan_emk_folder(&folder.name, &folder.path)
                    } else {
                        scan_folder(root, &folder.name, &folder.path)
                    };
                    results
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner())
                        .push((index, songs));
                }
            });
        }
    });
    for (index, songs) in results.into_inner().unwrap_or_else(|poisoned| poisoned.into_inner()) {
        folders[index].songs = Some(songs);
    }
    true
}

pub fn safe_name(name: &str) -> Result<&str, String> {
    if name.is_empty() || name.contains(['/', '\\', ':']) || name.contains("..") {
        return Err("invalid song name".into());
    }
    Ok(name)
}

/// Path to a companion file given its actual on-disk name (from `SongEntry`).
pub fn companion_path(
    root: &Path,
    kind: &str,
    folder: &str,
    name: &str,
) -> Result<PathBuf, String> {
    Ok(root
        .join(kind)
        .join(safe_name(folder)?)
        .join(safe_name(name)?))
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

/// The file a song plays from, with its on-disk name, chosen as
/// [`load_song`] chooses: the EMK container when there is one, else the
/// NCN `.mid`. Per-song caches (loudness) key on this file.
pub(crate) fn song_source_file(root: &Path, folder: &str, id: &str) -> Option<(PathBuf, String)> {
    let (folder, id) = (safe_name(folder).ok()?, safe_name(id).ok()?);
    let (kind, name) = match resolve_companion(root, "EMK", "emk", folder, id) {
        Some(name) => ("EMK", name),
        None => (
            "SONG",
            resolve_companion(root, "SONG", "mid", folder, id).unwrap_or_else(|| format!("{id}.mid")),
        ),
    };
    let path = companion_path(root, kind, folder, &name).ok()?;
    Some((path, format!("{kind}/{name}")))
}

/// Loads one song from disk: from an EMK container when the library has one
/// for this id, otherwise from the NCN triplet. `lyr` and `cur` are the
/// on-disk companion names recorded by `list_songs`; without them the names
/// are looked up case-insensitively.
pub fn load_song(
    root: &Path,
    folder: &str,
    id: &str,
    lyr: Option<&str>,
    cur: Option<&str>,
) -> Result<kuma_midi::NcnSong, String> {
    let (folder, id) = (safe_name(folder)?, safe_name(id)?);

    if let Some(name) = resolve_companion(root, "EMK", "emk", folder, id) {
        let bytes = fs::read(companion_path(root, "EMK", folder, &name)?)
            .map_err(|e| format!("cannot read .emk: {e}"))?;
        return kuma_midi::load_emk(&bytes).map_err(|e| e.to_string());
    }

    let lyr = match lyr {
        Some(name) => safe_name(name)?.to_owned(),
        None => resolve_companion(root, "LYRICS", "lyr", folder, id)
            .unwrap_or_else(|| format!("{id}.lyr")),
    };
    let cur = match cur {
        Some(name) => safe_name(name)?.to_owned(),
        None => resolve_companion(root, "CURSOR", "cur", folder, id)
            .unwrap_or_else(|| format!("{id}.cur")),
    };
    let mid = resolve_companion(root, "SONG", "mid", folder, id)
        .unwrap_or_else(|| format!("{id}.mid"));
    kuma_midi::load_ncn(
        &fs::read(companion_path(root, "SONG", folder, &mid)?)
            .map_err(|e| format!("cannot read .mid: {e}"))?,
        &fs::read(companion_path(root, "LYRICS", folder, &lyr)?)
            .map_err(|e| format!("cannot read .lyr: {e}"))?,
        &fs::read(companion_path(root, "CURSOR", folder, &cur)?)
            .map_err(|e| format!("cannot read .cur: {e}"))?,
    )
    .map_err(|e| e.to_string())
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
        fs::write(
            root.join("LYRICS").join("001").join("x.Lyr"),
            "Title\nArtist\n",
        )
        .unwrap();
        fs::write(root.join("CURSOR").join("001").join("X.CUR"), [0u8, 2]).unwrap();

        let songs = list_songs_inner(root.to_string_lossy().into_owned()).unwrap();
        let entry = songs.iter().find(|s| s.id == "X").expect("song listed");

        assert_eq!(entry.mid, "X.MID");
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

    fn temp_root(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "kuma-{tag}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ))
    }

    fn midi() -> Vec<u8> {
        let smf = midly::Smf {
            header: midly::Header::new(
                midly::Format::SingleTrack,
                midly::Timing::Metrical(midly::num::u15::new(480)),
            ),
            tracks: vec![vec![midly::TrackEvent {
                delta: midly::num::u28::new(0),
                kind: midly::TrackEventKind::Meta(midly::MetaMessage::EndOfTrack),
            }]],
        };
        let mut bytes = Vec::new();
        smf.write_std(&mut bytes).expect("fixture writes");
        bytes
    }

    /// Writes a part-table field the way real `.emk` files do: the narrowest
    /// type tag that fits.
    fn number_field(value: usize) -> Vec<u8> {
        if value <= usize::from(u8::MAX) {
            vec![0x02, value as u8]
        } else if value <= usize::from(u16::MAX) {
            let mut field = vec![0x03];
            field.extend_from_slice(&(value as u16).to_le_bytes());
            field
        } else {
            let mut field = vec![0x04];
            field.extend_from_slice(&(value as u32).to_le_bytes());
            field
        }
    }

    fn text_field(text: &[u8]) -> Vec<u8> {
        let mut field = vec![0x06, text.len() as u8];
        field.extend_from_slice(text);
        field
    }

    /// Builds an `.emk` container in the documented layout (see the `emk`
    /// module in `kuma-midi`), so the catalog can be tested without shipping
    /// a real song file.
    fn emk(parts: &[(&str, &[u8])]) -> Vec<u8> {
        use std::io::Write;

        let mut data = vec![0_u8; 0x65];
        data[..5].copy_from_slice(b".SFDS");
        let mut entries = Vec::new();
        for (name, raw) in parts {
            let begin = data.len();
            let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
            encoder.write_all(raw).expect("fixture compresses");
            data.extend_from_slice(&encoder.finish().expect("fixture finishes"));
            entries.push((*name, raw.len(), begin, data.len()));
        }
        let table_start = data.len();
        for (name, size, begin, end) in entries {
            data.extend_from_slice(b"SFDS");
            data.extend_from_slice(&text_field(name.as_bytes()));
            data.extend_from_slice(&number_field(size));
            data.extend_from_slice(&number_field(0));
            data.extend_from_slice(&number_field(begin));
            data.extend_from_slice(&number_field(end));
            data.extend_from_slice(&number_field(1));
            data.extend_from_slice(&number_field(0));
            data.extend_from_slice(&[0_u8; 16]);
            data.extend_from_slice(&text_field(b""));
            data.extend_from_slice(&number_field(0));
        }
        let table_end = data.len();
        data.extend_from_slice(&[0_u8; 8]);
        data[0x22..0x2A].copy_from_slice(&(table_start as u64).to_le_bytes());
        data[0x2A..0x32].copy_from_slice(&(table_end as u64).to_le_bytes());
        for (index, byte) in data.iter_mut().enumerate() {
            *byte ^= [0xAF, 0xF2, 0x4C, 0x9C, 0xE9, 0xEA, 0x99, 0x43][index % 8];
        }
        data
    }

    #[test]
    fn emk_songs_are_listed_and_loaded_from_their_container() {
        let root = temp_root("emk");
        fs::create_dir_all(root.join("EMK").join("001")).unwrap();
        let file = emk(&[
            (
                "SONG_INFO",
                b"CODE=X\r\nTITLE=Container Title\r\nARTIST=Container Artist\r\n",
            ),
            ("MIDI_DATA", &midi()),
            ("LYRIC_DATA", b"Title\nArtist\nC\n\nabc"),
            ("CURSOR_DATA", &[0_u8, 1, 0, 2, 0, 3, 0, 4]),
        ]);
        fs::write(root.join("EMK").join("001").join("X.emk"), file).unwrap();

        let songs = list_songs_inner(root.to_string_lossy().into_owned()).unwrap();
        let entry = songs.iter().find(|song| song.id == "X").expect("song listed");

        assert_eq!(entry.format, FORMAT_EMK);
        assert_eq!(entry.mid, "X.emk");
        assert_eq!(entry.title, "Container Title");
        assert_eq!(entry.artist, "Container Artist");
        assert!(entry.playable);

        let song = load_song(&root, "001", "X", None, None).unwrap();
        assert_eq!(song.title, "Container Title");
        assert_eq!(song.lines[0].text, "abc");

        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn an_ncn_triplet_wins_over_a_container_with_the_same_id() {
        let root = temp_root("emk-duplicate");
        for dir in ["SONG", "LYRICS", "CURSOR", "EMK"] {
            fs::create_dir_all(root.join(dir).join("001")).unwrap();
        }
        fs::write(root.join("SONG").join("001").join("X.mid"), [0_u8]).unwrap();
        fs::write(
            root.join("LYRICS").join("001").join("X.lyr"),
            "Title\nArtist\n",
        )
        .unwrap();
        fs::write(root.join("CURSOR").join("001").join("X.cur"), [0_u8, 2]).unwrap();
        let file = emk(&[
            ("MIDI_DATA", &midi()),
            ("LYRIC_DATA", b"T\nA\nC\n\nabc"),
            ("CURSOR_DATA", &[0_u8, 1, 0, 2, 0, 3, 0, 4]),
        ]);
        fs::write(root.join("EMK").join("001").join("X.emk"), file).unwrap();

        let songs = list_songs_inner(root.to_string_lossy().into_owned()).unwrap();

        assert_eq!(songs.iter().filter(|song| song.id == "X").count(), 1);
        let entry = songs.iter().find(|song| song.id == "X").unwrap();
        assert_eq!(entry.format, FORMAT_NCN);
        assert_eq!(entry.mid, "X.mid");

        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn an_unreadable_container_is_listed_but_not_playable() {
        let root = temp_root("emk-broken");
        fs::create_dir_all(root.join("EMK").join("001")).unwrap();
        fs::write(
            root.join("EMK").join("001").join("X.emk"),
            b"not an emk file",
        )
        .unwrap();

        let songs = list_songs_inner(root.to_string_lossy().into_owned()).unwrap();
        let entry = songs.iter().find(|song| song.id == "X").expect("song listed");

        assert_eq!(entry.format, FORMAT_EMK);
        assert!(!entry.playable);
        assert!(load_song(&root, "001", "X", None, None).is_err());

        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn the_loudness_key_follows_the_file_a_song_plays_from() {
        let root = temp_root("source-file");
        fs::create_dir_all(root.join("SONG/A")).unwrap();
        fs::create_dir_all(root.join("EMK/A")).unwrap();
        fs::write(root.join("SONG/A/Ncn1.MID"), b"").unwrap();
        fs::write(root.join("SONG/A/both.mid"), b"").unwrap();
        fs::write(root.join("EMK/A/Both.EMK"), b"").unwrap();

        let (path, name) = song_source_file(&root, "A", "ncn1").unwrap();
        assert_eq!((path, name.as_str()), (root.join("SONG/A/Ncn1.MID"), "SONG/Ncn1.MID"));
        // Like `load_song`, a container wins over a triplet with the same id.
        let (path, name) = song_source_file(&root, "A", "both").unwrap();
        assert_eq!((path, name.as_str()), (root.join("EMK/A/Both.EMK"), "EMK/Both.EMK"));
        assert!(song_source_file(&root, "..", "both").is_none());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_root_without_a_song_or_emk_folder_is_an_error() {
        let root = temp_root("empty");
        fs::create_dir_all(&root).unwrap();

        assert!(list_songs_inner(root.to_string_lossy().into_owned()).is_err());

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
        const MAX_UNTIMED_TAIL_LINES: usize = 3;

        fn shortfall_parts(message: &str) -> Option<(usize, usize)> {
            let rest = message.strip_prefix("invalid NCN data: cursor file has ")?;
            let (available, required) = rest.split_once(" values, but lyrics require ")?;
            Some((available.parse().ok()?, required.parse().ok()?))
        }

        fn message_prefix(message: &str) -> String {
            let Some((kind, detail)) = message.split_once(": ") else {
                return message.to_owned();
            };
            let prefix = detail
                .char_indices()
                .find_map(|(index, character)| character.is_ascii_digit().then_some(index))
                .map(|index| detail[..index].trim_end_matches([' ', ',', ':']))
                .unwrap_or(detail);
            format!(
                "{kind}: {}",
                prefix.split_whitespace().collect::<Vec<_>>().join(" ")
            )
        }

        fn trailing_line_count_for_shortfall(lyr: &[u8], shortfall: usize) -> Option<usize> {
            let lyr = lyr.strip_suffix(b"\n").unwrap_or(lyr);
            let mut lines: Vec<&[u8]> = lyr
                .split(|byte| *byte == b'\n')
                .map(|line| line.strip_suffix(b"\r").unwrap_or(line))
                .collect();
            while lines.len() > 4 && lines.last().is_some_and(|line| line.is_empty()) {
                lines.pop();
            }
            if lines.len() <= 4 {
                return None;
            }
            while lines.last().is_some_and(|line| {
                line.iter()
                    .all(|byte| byte.is_ascii_whitespace() || *byte == 0x1a)
            }) {
                lines.pop();
            }
            let mut running = 0;
            for (count, line) in lines[4..].iter().rev().enumerate() {
                running += line.len() + 1;
                if running >= shortfall {
                    return (running == shortfall).then_some(count + 1);
                }
            }
            None
        }

        #[derive(Default)]
        struct Bucket {
            count: usize,
            samples: Vec<String>,
        }

        fn add_sample(bucket: &mut Bucket, sample: String) {
            bucket.count += 1;
            if bucket.samples.len() < 5 {
                bucket.samples.push(sample);
            }
        }

        let root = std::env::var("KUMA_NCN_ROOT").unwrap();
        let started = std::time::Instant::now();
        let songs = list_songs_inner(root.clone()).unwrap();
        println!(
            "list_songs: {:?} for {} songs",
            started.elapsed(),
            songs.len()
        );
        let root = PathBuf::from(root);
        let mut failures: std::collections::HashMap<String, usize> =
            std::collections::HashMap::new();
        let mut cursor_buckets: std::collections::HashMap<i64, Bucket> =
            std::collections::HashMap::new();
        let mut other_buckets: std::collections::HashMap<String, Bucket> =
            std::collections::HashMap::new();
        let mut shortfall_over_cap_bucket = Bucket::default();
        let mut shortfall_not_absorbable_bucket = Bucket::default();
        let mut shortfall_over_cap = 0;
        let mut shortfall_not_absorbable = 0;
        let mut emk_songs = 0;
        let mut ok = 0;
        for entry in &songs {
            let is_emk = entry.format == FORMAT_EMK;
            if is_emk {
                emk_songs += 1;
            }
            let result = load_song(
                &root,
                &entry.folder,
                &entry.id,
                Some(&entry.lyr),
                Some(&entry.cur),
            );
            match result {
                Ok(_) => ok += 1,
                Err(message) => {
                    *failures.entry(message.clone()).or_insert(0) += 1;
                    let sample = format!("{}/{}", entry.folder, entry.id);
                    if let Some((available, required)) = shortfall_parts(&message) {
                        let shortfall = required.saturating_sub(available);
                        // The trailing-line analysis reads the raw .lyr, which
                        // only an NCN triplet has.
                        if !is_emk {
                            match trailing_line_count_for_shortfall(
                                &fs::read(
                                    companion_path(&root, "LYRICS", &entry.folder, &entry.lyr)
                                        .unwrap(),
                                )
                                .unwrap_or_default(),
                                shortfall,
                            ) {
                                Some(line_count) if line_count > MAX_UNTIMED_TAIL_LINES => {
                                    shortfall_over_cap += 1;
                                    add_sample(&mut shortfall_over_cap_bucket, sample.clone());
                                }
                                Some(_) => {}
                                None => {
                                    shortfall_not_absorbable += 1;
                                    add_sample(
                                        &mut shortfall_not_absorbable_bucket,
                                        sample.clone(),
                                    );
                                }
                            }
                        }
                        add_sample(cursor_buckets.entry(shortfall as i64).or_default(), sample);
                    } else {
                        add_sample(
                            other_buckets.entry(message_prefix(&message)).or_default(),
                            sample,
                        );
                    }
                }
            }
        }
        println!("EMK container songs in this library: {emk_songs}");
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
                match (
                    parts.next().and_then(|a| a.parse::<i64>().ok()),
                    parts.next().and_then(|b| b.parse::<i64>().ok()),
                ) {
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
        println!(
            "cursor shortfalls needing more than {MAX_UNTIMED_TAIL_LINES} trailing lines: {shortfall_over_cap}"
        );
        println!(
            "cursor shortfalls not absorbable by a trailing suffix: {shortfall_not_absorbable}"
        );
        println!("other failure kinds: {other}");
        println!(
            "cursor shortfalls needing more than {MAX_UNTIMED_TAIL_LINES} trailing lines; samples: {}",
            shortfall_over_cap_bucket.samples.join(", ")
        );
        println!(
            "cursor shortfalls not absorbable by a trailing suffix; samples: {}",
            shortfall_not_absorbable_bucket.samples.join(", ")
        );
        println!("--- cursor-shortfall buckets by delta, with samples ---");
        let mut cursor_buckets: Vec<_> = cursor_buckets.into_iter().collect();
        cursor_buckets.sort_by_key(|(delta, _)| *delta);
        for (delta, bucket) in cursor_buckets {
            println!(
                "delta {delta:>4}: {:>6} songs; samples: {}",
                bucket.count,
                bucket.samples.join(", ")
            );
        }
        println!("--- other failure buckets by message prefix, with samples ---");
        let mut other_buckets: Vec<_> = other_buckets.into_iter().collect();
        other_buckets.sort_by_key(|(_, bucket)| std::cmp::Reverse(bucket.count));
        for (prefix, bucket) in other_buckets {
            println!(
                "{:>6} songs; {prefix}; samples: {}",
                bucket.count,
                bucket.samples.join(", ")
            );
        }
    }
}
