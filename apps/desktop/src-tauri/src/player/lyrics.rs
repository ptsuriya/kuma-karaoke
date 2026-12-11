//! Search by lyrics (G4).
//!
//! Every song's lyrics are folded (lower case, no Thai tone marks, no spaces or
//! punctuation) and kept as Windows-874 bytes, one byte per Thai letter, in a
//! single blob with a 0 between songs. A query is folded the same way and found
//! with `memchr::memmem`, so a search over the whole 77,000-song library is one
//! pass over about 100 MB. The blob is built on worker threads after the
//! library is listed and cached next to the catalog cache.

use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
};

use serde::Serialize;

use super::catalog::{FORMAT_EMK, SongEntry};

const CACHE_FILE: &str = ".kuma_lyrics.v1.bin";
const MAGIC: &[u8; 4] = b"KLX1";

/// Lyric lines start after the title, artist, key and one more header line.
const HEADER_LINES: usize = 4;

/// Whether `c` survives folding: Thai tone marks and signs U+0E47–U+0E4E,
/// spaces and punctuation are dropped, so "เบอร์" matches "เบอร".
fn kept(c: char) -> bool {
    !('\u{0E47}'..='\u{0E4E}').contains(&c) && !c.is_whitespace() && !c.is_ascii_punctuation()
}

/// Folds `text` for matching and encodes it as Windows-874.
pub(crate) fn fold(text: &str) -> Vec<u8> {
    // Sara am typed as nikhahit + sara aa is the same letter as U+0E33.
    let text = text.replace("\u{0E4D}\u{0E32}", "\u{0E33}");
    let folded: String = text.chars().filter(|c| kept(*c)).flat_map(char::to_lowercase).collect();
    let (bytes, _, _) = encoding_rs::WINDOWS_874.encode(&folded);
    bytes.into_owned()
}

/// Folds raw `.lyr` bytes: skips the header lines and joins the rest.
fn fold_lyr(bytes: &[u8]) -> Vec<u8> {
    let text = encoding_rs::WINDOWS_874.decode_without_bom_handling(bytes).0;
    let body: String = text.lines().skip(HEADER_LINES).collect::<Vec<_>>().join(" ");
    fold(&body)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SongRef {
    pub folder: String,
    pub id: String,
}

#[derive(Debug, Default)]
pub(crate) struct LyricsIndex {
    songs: Vec<SongRef>,
    /// Where each song's text starts in `blob`.
    starts: Vec<u32>,
    blob: Vec<u8>,
}

impl LyricsIndex {
    fn from_texts(entries: Vec<(SongRef, Vec<u8>)>) -> Self {
        let mut index = Self::default();
        for (song, text) in entries {
            index.starts.push(index.blob.len() as u32);
            index.blob.extend(text.iter().copied().filter(|b| *b != 0));
            index.blob.push(0);
            index.songs.push(song);
        }
        index
    }

    /// Songs whose lyrics contain `query`, in library order, at most `limit`.
    pub(crate) fn search(&self, query: &str, limit: usize) -> Vec<SongRef> {
        let needle = fold(query);
        if needle.is_empty() {
            return Vec::new();
        }
        let finder = memchr::memmem::Finder::new(&needle);
        let mut found = Vec::new();
        let mut from = 0;
        while found.len() < limit {
            let Some(at) = finder.find(&self.blob[from..]) else { break };
            let position = (from + at) as u32;
            let song = self.starts.partition_point(|start| *start <= position) - 1;
            found.push(self.songs[song].clone());
            // One hit per song: carry on from the next song.
            from = self.starts.get(song + 1).map_or(self.blob.len(), |next| *next as usize);
        }
        found
    }

    fn write(&self, path: &Path, signature: u64) -> io::Result<()> {
        let mut out = Vec::with_capacity(self.blob.len() + self.songs.len() * 24 + 32);
        out.extend_from_slice(MAGIC);
        out.extend_from_slice(&signature.to_le_bytes());
        out.extend_from_slice(&(self.songs.len() as u32).to_le_bytes());
        for (song, start) in self.songs.iter().zip(&self.starts) {
            for part in [&song.folder, &song.id] {
                let bytes = part.as_bytes();
                out.extend_from_slice(&(bytes.len() as u16).to_le_bytes());
                out.extend_from_slice(bytes);
            }
            out.extend_from_slice(&start.to_le_bytes());
        }
        out.extend_from_slice(&(self.blob.len() as u64).to_le_bytes());
        out.extend_from_slice(&self.blob);
        let temporary = path.with_extension("tmp");
        fs::File::create(&temporary)?.write_all(&out)?;
        fs::rename(temporary, path)
    }

    fn read(path: &Path, signature: u64) -> Option<Self> {
        let mut data = Vec::new();
        fs::File::open(path).ok()?.read_to_end(&mut data).ok()?;
        let mut at = 0;
        let mut take = |count: usize| {
            let part = data.get(at..at + count)?;
            at += count;
            Some(part)
        };
        if take(4)? != MAGIC || u64::from_le_bytes(take(8)?.try_into().ok()?) != signature {
            return None;
        }
        let count = u32::from_le_bytes(take(4)?.try_into().ok()?) as usize;
        let mut index = Self::default();
        for _ in 0..count {
            let mut text = || {
                let len = u16::from_le_bytes(take(2)?.try_into().ok()?) as usize;
                String::from_utf8(take(len)?.to_vec()).ok()
            };
            let folder = text()?;
            let id = text()?;
            index.songs.push(SongRef { folder, id });
            index.starts.push(u32::from_le_bytes(take(4)?.try_into().ok()?));
        }
        let len = u64::from_le_bytes(take(8)?.try_into().ok()?) as usize;
        index.blob = take(len)?.to_vec();
        Some(index)
    }
}

/// FNV-1a, stable across builds (the std hasher is not).
fn fnv(hash: u64, bytes: &[u8]) -> u64 {
    bytes.iter().fold(hash, |hash, byte| (hash ^ u64::from(*byte)).wrapping_mul(0x100_0000_01b3))
}

/// Changes whenever a lyrics or EMK folder, or the song list, changes.
fn signature(root: &Path, songs: &[SongEntry]) -> u64 {
    let mut hash = 0xcbf2_9ce4_8422_2325;
    for dir in ["LYRICS", "EMK"] {
        let Ok(folders) = fs::read_dir(root.join(dir)) else { continue };
        let mut stamps: Vec<(String, u128)> = folders
            .flatten()
            .map(|folder| {
                let modified = folder
                    .metadata()
                    .and_then(|meta| meta.modified())
                    .ok()
                    .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |since| since.as_nanos());
                (folder.file_name().to_string_lossy().into_owned(), modified)
            })
            .collect();
        stamps.sort();
        for (name, modified) in stamps {
            hash = fnv(hash, dir.as_bytes());
            hash = fnv(hash, name.as_bytes());
            hash = fnv(hash, &modified.to_le_bytes());
        }
    }
    hash = fnv(hash, &(songs.len() as u64).to_le_bytes());
    hash
}

/// The folded lyrics of one song, or an empty text if they cannot be read.
fn song_text(root: &Path, song: &SongEntry) -> Vec<u8> {
    if song.format == FORMAT_EMK {
        let path = root.join("EMK").join(&song.folder).join(&song.mid);
        return fs::read(path)
            .ok()
            .and_then(|bytes| kuma_midi::decode_emk(&bytes).ok())
            .map(|parts| fold_lyr(&parts.lyrics))
            .unwrap_or_default();
    }
    fs::read(root.join("LYRICS").join(&song.folder).join(&song.lyr))
        .map(|bytes| fold_lyr(&bytes))
        .unwrap_or_default()
}

/// Reads and folds every song's lyrics on all cores, in `songs` order.
fn build(root: &Path, songs: &[SongEntry]) -> LyricsIndex {
    let workers = thread::available_parallelism().map_or(4, |count| count.get()).min(16).max(1);
    let next = AtomicUsize::new(0);
    let results: Mutex<Vec<(usize, Vec<u8>)>> = Mutex::new(Vec::with_capacity(songs.len()));
    const BATCH: usize = 256;
    thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                loop {
                    let start = next.fetch_add(BATCH, Ordering::Relaxed);
                    if start >= songs.len() {
                        break;
                    }
                    let end = (start + BATCH).min(songs.len());
                    let batch: Vec<(usize, Vec<u8>)> =
                        (start..end).map(|index| (index, song_text(root, &songs[index]))).collect();
                    results
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner())
                        .extend(batch);
                }
            });
        }
    });
    let mut texts = results.into_inner().unwrap_or_else(|poisoned| poisoned.into_inner());
    texts.sort_by_key(|(index, _)| *index);
    LyricsIndex::from_texts(
        texts
            .into_iter()
            .map(|(index, text)| {
                let song = &songs[index];
                (SongRef { folder: song.folder.clone(), id: song.id.clone() }, text)
            })
            .collect(),
    )
}

/// The index for the library last listed, while it is being built or once ready.
#[derive(Default)]
pub(crate) struct LyricsState {
    root: Option<PathBuf>,
    building: bool,
    index: Option<Arc<LyricsIndex>>,
}

#[derive(Debug, Serialize)]
pub struct LyricsSearch {
    /// False while the index is still being built.
    pub ready: bool,
    pub songs: Vec<SongRef>,
}

/// Starts (re)building the index for `root` in the background, unless one
/// for the same library is ready or under way. Uses the cache when it matches.
pub(crate) fn refresh(state: &Arc<Mutex<LyricsState>>, root: &Path, songs: Vec<SongEntry>) {
    {
        let Ok(mut current) = state.lock() else { return };
        if current.building && current.root.as_deref() == Some(root) {
            return;
        }
        current.root = Some(root.to_path_buf());
        current.building = true;
    }
    let state = Arc::clone(state);
    let root = root.to_path_buf();
    thread::spawn(move || {
        let signature = signature(&root, &songs);
        let cache = root.join(CACHE_FILE);
        let index = LyricsIndex::read(&cache, signature).unwrap_or_else(|| {
            let index = build(&root, &songs);
            if let Err(error) = index.write(&cache, signature) {
                eprintln!("cannot write the lyrics cache: {error}");
            }
            index
        });
        if let Ok(mut current) = state.lock()
            && current.root.as_deref() == Some(root.as_path())
        {
            current.index = Some(Arc::new(index));
            current.building = false;
        }
    });
}

pub(crate) fn search(state: &Mutex<LyricsState>, query: &str, limit: usize) -> LyricsSearch {
    let index = state.lock().ok().and_then(|current| current.index.clone());
    match index {
        Some(index) => LyricsSearch { ready: true, songs: index.search(query, limit.clamp(1, 500)) },
        None => LyricsSearch { ready: false, songs: Vec::new() },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn song(id: &str) -> SongRef {
        SongRef { folder: "A".into(), id: id.into() }
    }

    fn lyr(lines: &str) -> Vec<u8> {
        encoding_rs::WINDOWS_874.encode(&format!("T\nA\nK\n\n{lines}")).0.into_owned()
    }

    #[test]
    fn folding_drops_tone_marks_spaces_and_case() {
        assert_eq!(fold("ขอใจเธอแลก เบอร์โทร"), fold("ขอใจเธอแลกเบอรโทร"));
        assert_eq!(fold("Love  Me!"), fold("loveme"));
        assert_eq!(fold("ไม้เอก ไม้โท"), fold("ไมเอกไมโท"));
        assert_eq!(fold("น\u{0E4D}\u{0E32}"), fold("นำ"));
    }

    #[test]
    fn finds_each_song_once_in_order_and_skips_the_header() {
        let index = LyricsIndex::from_texts(vec![
            (song("1"), fold_lyr(&lyr("ฝนตกที่หน้าต่าง\nฝนตกอีกแล้ว"))),
            (song("2"), fold_lyr(&lyr("คิดถึงเธอทุกวัน"))),
            (song("3"), fold_lyr(&lyr("ฝนพรำ"))),
        ]);
        assert_eq!(index.search("ฝน", 10), vec![song("1"), song("3")]);
        assert_eq!(index.search("คิดถึง เธอ", 10), vec![song("2")]);
        assert_eq!(index.search("ฝน", 1), vec![song("1")]);
        assert!(index.search("T", 10).is_empty(), "header lines are not lyrics");
        assert!(index.search("  ", 10).is_empty());
    }

    #[test]
    fn a_match_never_spans_two_songs() {
        let index = LyricsIndex::from_texts(vec![
            (song("1"), fold_lyr(&lyr("ab"))),
            (song("2"), fold_lyr(&lyr("cd"))),
        ]);
        assert!(index.search("bc", 10).is_empty());
    }

    /// `KUMA_NCN_ROOT=... cargo test --release -p kuma-desktop lyrics_on_the_real_library -- --ignored --nocapture`
    #[test]
    #[ignore = "needs a real song library in KUMA_NCN_ROOT"]
    fn lyrics_on_the_real_library() {
        let root = std::env::var("KUMA_NCN_ROOT").expect("KUMA_NCN_ROOT");
        let songs = super::super::catalog::list_songs_inner(root.clone()).expect("lists");
        let started = std::time::Instant::now();
        let index = build(Path::new(&root), &songs);
        println!("build: {:?} for {} songs, blob {} MB", started.elapsed(), songs.len(), index.blob.len() / 1_000_000);
        for query in ["คิดถึง", "ขอใจเธอแลกเบอรโทร", "รักเธอ", "love"] {
            let started = std::time::Instant::now();
            let found = index.search(query, 50);
            println!("search {query}: {} hits in {:?}", found.len(), started.elapsed());
        }
        let path = std::env::temp_dir().join("kuma-lyrics-real.bin");
        let started = std::time::Instant::now();
        index.write(&path, 1).unwrap();
        let written = started.elapsed();
        let started = std::time::Instant::now();
        LyricsIndex::read(&path, 1).expect("reads");
        println!("cache write {written:?}, read {:?}", started.elapsed());
        fs::remove_file(path).ok();
    }

    #[test]
    fn the_cache_round_trips_and_rejects_another_signature() {
        let index = LyricsIndex::from_texts(vec![(song("1"), fold_lyr(&lyr("สวัสดีปีใหม่")))]);
        let path = std::env::temp_dir().join(format!("kuma-lyrics-{}.bin", std::process::id()));
        index.write(&path, 7).unwrap();
        let back = LyricsIndex::read(&path, 7).expect("reads back");
        assert_eq!(back.search("ปีใหม่", 5), vec![song("1")]);
        assert!(LyricsIndex::read(&path, 8).is_none());
        fs::remove_file(path).ok();
    }
}
