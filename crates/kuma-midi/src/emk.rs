//! Loader for `.emk` (eXtreme Karaoke) song containers.
//!
//! An `.emk` file carries one NCN triplet (`.mid` + `.lyr` + `.cur`) plus
//! metadata in a single file: the whole file is obfuscated with a fixed
//! 8-byte XOR key, every part is its own zlib stream, and a table near the end
//! of the file records where each part's stream starts and ends. The decoded
//! parts are handed to [`crate::load_ncn`], so an EMK song behaves exactly
//! like the same song stored as three NCN files.
//!
//! The container layout is the publicly documented one (see
//! `docs/adr/0007-emk-support.md`); this module is an independent
//! implementation of that documented format.

use std::io::Read;

use encoding_rs::WINDOWS_874;
use flate2::read::ZlibDecoder;

use crate::{MidiError, NcnSong, load_ncn};

/// The fixed key every `.emk` file is XORed with, repeating.
const XOR_KEY: [u8; 8] = [0xAF, 0xF2, 0x4C, 0x9C, 0xE9, 0xEA, 0x99, 0x43];
/// The first bytes of the file once the XOR key has been removed.
const FILE_MAGIC: &[u8] = b".SFDS";
/// Every part-table entry starts with these four bytes.
const ENTRY_MAGIC: &[u8] = b"SFDS";
/// Offset of the `u64` holding where the part table starts.
const TABLE_START_OFFSET: usize = 0x22;
/// Offset of the `u64` holding where the part table ends.
const TABLE_END_OFFSET: usize = 0x2A;
/// A part's checksum, stored raw after its stream range. It is not verified:
/// zlib already checksums every stream, so a corrupted part is rejected
/// without it.
const CHECKSUM_LEN: usize = 16;
/// Initial capacity for an inflated part, capped so a bogus declared size
/// cannot make the loader allocate wildly before anything has been read.
const MAX_PREALLOCATED: usize = 1 << 20;

/// The decoded parts of an `.emk` file.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct EmkParts {
    /// The `HEADER` part: format signature and version. Informational.
    pub header: Option<Vec<u8>>,
    /// The `SONG_INFO` part: `KEY=VALUE` metadata, Windows-874 encoded.
    pub song_info: Option<Vec<u8>>,
    /// The `MIDI_DATA` part: the song's Standard MIDI File.
    pub midi: Vec<u8>,
    /// The `LYRIC_DATA` part: the song's NCN `.lyr` file.
    pub lyrics: Vec<u8>,
    /// The `CURSOR_DATA` part: the song's NCN `.cur` file.
    pub cursor: Vec<u8>,
}

/// Metadata from an `.emk` file's `SONG_INFO` part.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct EmkInfo {
    pub code: String,
    pub title: String,
    pub artist: String,
    pub key: String,
}

/// Splits an `.emk` file into its parts without parsing them further.
pub fn decode_emk(bytes: &[u8]) -> Result<EmkParts, MidiError> {
    let mut data = bytes.to_vec();
    for (index, byte) in data.iter_mut().enumerate() {
        *byte ^= XOR_KEY[index % XOR_KEY.len()];
    }
    if !data.starts_with(FILE_MAGIC) {
        return Err(invalid(
            "not an EMK file (no .SFDS signature under the XOR key)",
        ));
    }
    let table_start = read_offset(&data, TABLE_START_OFFSET)?;
    let table_end = read_offset(&data, TABLE_END_OFFSET)?;
    let table = data.get(table_start..table_end).ok_or_else(|| {
        invalid(format!(
            "part table range {table_start}..{table_end} is outside the file"
        ))
    })?;

    let mut raw = RawParts::default();
    let mut reader = Table {
        bytes: table,
        offset: 0,
    };
    while reader.offset < table.len() {
        if reader.take(ENTRY_MAGIC.len(), "entry signature")? != ENTRY_MAGIC {
            return Err(invalid("part table entry is not marked SFDS"));
        }
        let name = match reader.field("part name")? {
            Field::Text(bytes) => String::from_utf8_lossy(bytes).into_owned(),
            _ => return Err(invalid("part name is not a string")),
        };
        let size = reader.field("part size")?.number("part size")?;
        reader.field("unknown field")?;
        let begin = reader.field("part start")?.number("part start")?;
        let end = reader.field("part end")?.number("part end")?;
        reader.field("unknown field")?;
        reader.field("unknown field")?;
        reader.take(CHECKSUM_LEN, "part checksum")?;
        reader.field("unknown field")?;
        reader.field("unknown field")?;

        let stream = data.get(begin..end).ok_or_else(|| {
            invalid(format!(
                "{name} stream range {begin}..{end} is outside the file"
            ))
        })?;
        raw.store(&name, inflate(stream, size, &name)?);
    }

    Ok(EmkParts {
        header: raw.header,
        song_info: raw.song_info,
        midi: raw.midi.ok_or_else(|| invalid("no MIDI_DATA part"))?,
        lyrics: raw.lyrics.ok_or_else(|| invalid("no LYRIC_DATA part"))?,
        cursor: raw.cursor.ok_or_else(|| invalid("no CURSOR_DATA part"))?,
    })
}

/// Loads an `.emk` file as a playable song.
///
/// The parts are the NCN triplet, so this is [`crate::load_ncn`] with the
/// container unwrapped. `SONG_INFO` is the container's own metadata and wins
/// over the `.lyr` header when it names a title, artist or key.
pub fn load_emk(bytes: &[u8]) -> Result<NcnSong, MidiError> {
    let parts = decode_emk(bytes)?;
    let mut song = load_ncn(&parts.midi, &parts.lyrics, &parts.cursor)?;
    if let Some(info) = parts.song_info.as_deref().map(parse_song_info) {
        if !info.title.is_empty() {
            song.title = info.title;
        }
        if !info.artist.is_empty() {
            song.artist = info.artist;
        }
        if !info.key.is_empty() {
            song.key = info.key;
        }
    }
    Ok(song)
}

/// Reads the `KEY=VALUE` lines of a `SONG_INFO` part, decoded as Windows-874
/// (the encoding the Thai files in the wild use). Unknown keys are ignored.
pub fn parse_song_info(bytes: &[u8]) -> EmkInfo {
    let text = WINDOWS_874.decode_without_bom_handling(bytes).0;
    let mut info = EmkInfo::default();
    for line in text.split('\n') {
        let Some((key, value)) = line.trim_end_matches('\r').split_once('=') else {
            continue;
        };
        let value = value.trim();
        let slot = match key.trim().to_ascii_uppercase().as_str() {
            "CODE" => &mut info.code,
            "TITLE" => &mut info.title,
            "ARTIST" => &mut info.artist,
            "KEY" => &mut info.key,
            _ => continue,
        };
        *slot = value.to_owned();
    }
    info
}

fn invalid(message: impl Into<String>) -> MidiError {
    MidiError::InvalidEmk(message.into())
}

fn read_offset(data: &[u8], offset: usize) -> Result<usize, MidiError> {
    let bytes = data
        .get(offset..offset + 8)
        .ok_or_else(|| invalid("file is too short to hold the part table offsets"))?;
    let value = u64::from_le_bytes([
        bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
    ]);
    usize::try_from(value).map_err(|_| invalid("part table offset does not fit this platform"))
}

/// Inflates one part's zlib stream, which must produce exactly `expected`
/// bytes. Reading stops one byte past the declared size, so a stream that
/// inflates to more than the table claims is rejected instead of being
/// decompressed without bound.
fn inflate(stream: &[u8], expected: usize, name: &str) -> Result<Vec<u8>, MidiError> {
    let mut out = Vec::with_capacity(expected.min(MAX_PREALLOCATED));
    let read = ZlibDecoder::new(stream)
        .take(expected as u64 + 1)
        .read_to_end(&mut out)
        .map_err(|error| invalid(format!("{name} is not a valid zlib stream: {error}")))?;
    if read != expected {
        return Err(invalid(format!(
            "{name} inflates to {read} bytes, but the part table declares {expected}"
        )));
    }
    Ok(out)
}

/// One typed value in a part-table entry. The type tag tells the reader how
/// many bytes the value occupies, which is the only thing the fields whose
/// meaning the format does not define are used for.
enum Field<'a> {
    Byte(u8),
    U16(u16),
    U32(u32),
    Text(&'a [u8]),
}

impl Field<'_> {
    fn number(&self, what: &str) -> Result<usize, MidiError> {
        match self {
            Self::Byte(value) => Ok(usize::from(*value)),
            Self::U16(value) => Ok(usize::from(*value)),
            Self::U32(value) => Ok(*value as usize),
            Self::Text(_) => Err(invalid(format!("{what} is a string, not a number"))),
        }
    }
}

/// Cursor over the part table. Every read is bounds-checked, so a truncated
/// or hostile table is an error rather than a panic.
struct Table<'a> {
    bytes: &'a [u8],
    offset: usize,
}

impl<'a> Table<'a> {
    fn take(&mut self, len: usize, what: &str) -> Result<&'a [u8], MidiError> {
        let end = self
            .offset
            .checked_add(len)
            .ok_or_else(|| invalid(format!("{what} overflows the part table")))?;
        let slice = self
            .bytes
            .get(self.offset..end)
            .ok_or_else(|| invalid(format!("{what} runs past the part table")))?;
        self.offset = end;
        Ok(slice)
    }

    fn field(&mut self, what: &str) -> Result<Field<'a>, MidiError> {
        let tag = self.take(1, what)?[0];
        match tag {
            0x02 => Ok(Field::Byte(self.take(1, what)?[0])),
            0x03 => {
                let bytes = self.take(2, what)?;
                Ok(Field::U16(u16::from_le_bytes([bytes[0], bytes[1]])))
            }
            0x04 => {
                let bytes = self.take(4, what)?;
                Ok(Field::U32(u32::from_le_bytes([
                    bytes[0], bytes[1], bytes[2], bytes[3],
                ])))
            }
            0x06 => {
                let len = usize::from(self.take(1, what)?[0]);
                Ok(Field::Text(self.take(len, what)?))
            }
            other => Err(invalid(format!(
                "unknown field type 0x{other:02x} in {what}"
            ))),
        }
    }
}

/// Parts as they appear in the table, before the required ones are checked.
#[derive(Default)]
struct RawParts {
    header: Option<Vec<u8>>,
    song_info: Option<Vec<u8>>,
    midi: Option<Vec<u8>>,
    lyrics: Option<Vec<u8>>,
    cursor: Option<Vec<u8>>,
}

impl RawParts {
    /// The first entry with a given name wins; real files list each part once.
    fn store(&mut self, name: &str, part: Vec<u8>) {
        let slot = match name {
            "HEADER" => &mut self.header,
            "SONG_INFO" => &mut self.song_info,
            "MIDI_DATA" => &mut self.midi,
            "LYRIC_DATA" => &mut self.lyrics,
            // Public decoders disagree on this part's name; both occur.
            "CURSOR_DATA" | "CUR_DATA" => &mut self.cursor,
            _ => return,
        };
        slot.get_or_insert(part);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{Compression, write::ZlibEncoder};
    use midly::{
        Format, Header, Smf, Timing, TrackEvent, TrackEventKind,
        num::{u15, u28},
    };
    use std::io::Write;

    /// Real files start their first part here; the bytes before it hold the
    /// signature and the two table offsets.
    const FRONT_MATTER: usize = 0x65;

    fn midi(ticks_per_quarter: u16) -> Vec<u8> {
        let smf = Smf {
            header: Header::new(
                Format::SingleTrack,
                Timing::Metrical(u15::new(ticks_per_quarter)),
            ),
            tracks: vec![vec![TrackEvent {
                delta: u28::new(0),
                kind: TrackEventKind::Meta(midly::MetaMessage::EndOfTrack),
            }]],
        };
        let mut bytes = Vec::new();
        smf.write_std(&mut bytes).expect("fixture writes");
        bytes
    }

    fn cursor(values: &[u16]) -> Vec<u8> {
        values
            .iter()
            .flat_map(|value| value.to_le_bytes())
            .collect()
    }

    /// A minimal but valid NCN triplet: title, artist and key header lines,
    /// then one three-byte lyric line with its four cursor values.
    fn triplet() -> (Vec<u8>, Vec<u8>, Vec<u8>) {
        let lyrics = b"\xCA\xD8\xA2\xCA\xD1\xB9\xB5\xEC\r\n\xB9\xD1\xA1\xC3\xE9\xCD\xA7\r\nC\r\n\r\n\xA1\xD2\xC7\r\n";
        (midi(480), lyrics.to_vec(), cursor(&[0, 1, 2, 3]))
    }

    /// Writes a field the way real files do: the narrowest type tag that fits.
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

    fn compress(raw: &[u8]) -> Vec<u8> {
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(raw).expect("fixture compresses");
        encoder.finish().expect("fixture finishes")
    }

    fn seal(mut plain: Vec<u8>) -> Vec<u8> {
        for (index, byte) in plain.iter_mut().enumerate() {
            *byte ^= XOR_KEY[index % XOR_KEY.len()];
        }
        plain
    }

    /// Appends the part table for `entries`, records where it is, and returns
    /// the finished (still unobfuscated) file.
    fn assemble(mut data: Vec<u8>, entries: &[(String, usize, usize, usize)]) -> Vec<u8> {
        let table_start = data.len();
        for (name, declared, begin, end) in entries {
            data.extend_from_slice(ENTRY_MAGIC);
            data.extend_from_slice(&text_field(name.as_bytes()));
            data.extend_from_slice(&number_field(*declared));
            data.extend_from_slice(&number_field(0));
            data.extend_from_slice(&number_field(*begin));
            data.extend_from_slice(&number_field(*end));
            data.extend_from_slice(&number_field(1));
            data.extend_from_slice(&number_field(0));
            data.extend_from_slice(&[0_u8; CHECKSUM_LEN]);
            data.extend_from_slice(&text_field(b""));
            data.extend_from_slice(&number_field(0));
        }
        let table_end = data.len();
        // Real files pad the end of the file with eight zero bytes.
        data.extend_from_slice(&[0_u8; 8]);
        data[TABLE_START_OFFSET..TABLE_START_OFFSET + 8]
            .copy_from_slice(&(table_start as u64).to_le_bytes());
        data[TABLE_END_OFFSET..TABLE_END_OFFSET + 8]
            .copy_from_slice(&(table_end as u64).to_le_bytes());
        data
    }

    /// Builds an `.emk` file with the given parts in the documented layout.
    fn build_emk(parts: &[(&str, &[u8])]) -> Vec<u8> {
        let mut data = vec![0_u8; FRONT_MATTER];
        data[..FILE_MAGIC.len()].copy_from_slice(FILE_MAGIC);
        let mut entries = Vec::new();
        for (name, raw) in parts {
            let begin = data.len();
            data.extend_from_slice(&compress(raw));
            entries.push(((*name).to_owned(), raw.len(), begin, data.len()));
        }
        seal(assemble(data, &entries))
    }

    #[test]
    fn decodes_every_part_byte_for_byte() {
        let (mid, lyr, cur) = triplet();
        let info = b"CODE=SNK1\r\nTITLE=T\r\n";
        let file = build_emk(&[
            ("HEADER", b"SIGNATURE=EMK\r\nVERSION=2\r\n"),
            ("SONG_INFO", info),
            ("MIDI_DATA", &mid),
            ("LYRIC_DATA", &lyr),
            ("CURSOR_DATA", &cur),
        ]);

        let parts = decode_emk(&file).unwrap();

        assert_eq!(
            parts.header.as_deref(),
            Some(&b"SIGNATURE=EMK\r\nVERSION=2\r\n"[..])
        );
        assert_eq!(parts.song_info.as_deref(), Some(&info[..]));
        assert_eq!(parts.midi, mid);
        assert_eq!(parts.lyrics, lyr);
        assert_eq!(parts.cursor, cur);
    }

    #[test]
    fn reads_wide_fields_for_parts_beyond_64k() {
        // A part big enough to push every later offset past u16, which real
        // files encode with the 32-bit field type. Its name is not one the
        // loader knows, so it must also be skipped without complaint.
        let filler = vec![0x41_u8; 70_000];
        let (mid, lyr, cur) = triplet();
        let file = build_emk(&[
            ("FILLER", &filler),
            ("MIDI_DATA", &mid),
            ("LYRIC_DATA", &lyr),
            ("CURSOR_DATA", &cur),
        ]);

        let parts = decode_emk(&file).unwrap();

        assert_eq!(parts.midi, mid);
        assert_eq!(parts.lyrics, lyr);
        assert_eq!(parts.cursor, cur);
    }

    #[test]
    fn loads_the_ncn_triplet_from_a_container() {
        let (mid, lyr, cur) = triplet();
        let file = build_emk(&[
            ("MIDI_DATA", &mid),
            ("LYRIC_DATA", &lyr),
            ("CURSOR_DATA", &cur),
        ]);

        let song = load_emk(&file).unwrap();

        // Without a SONG_INFO part the .lyr header supplies the metadata.
        assert_eq!(song.title, "สุขสันต์");
        assert_eq!(song.artist, "นักร้อง");
        assert_eq!(song.key, "C");
        assert_eq!(song.lines[0].text, "กาว");
    }

    #[test]
    fn song_info_metadata_overrides_the_lyr_header() {
        let (mid, lyr, cur) = triplet();
        let info = b"CODE=SNK1\r\nTITLE=\xA1\xD2\xC7\r\nARTIST=\xB9\xD1\xA1\xC3\xE9\xCD\xA7\r\nKEY=F#\r\n";
        let file = build_emk(&[
            ("SONG_INFO", info),
            ("MIDI_DATA", &mid),
            ("LYRIC_DATA", &lyr),
            ("CURSOR_DATA", &cur),
        ]);

        let song = load_emk(&file).unwrap();

        assert_eq!(song.title, "กาว");
        assert_eq!(song.artist, "นักร้อง");
        assert_eq!(song.key, "F#");
    }

    #[test]
    fn song_info_is_decoded_as_windows_874() {
        let info = parse_song_info(
            b"CODE=SNK5013\r\nTITLE=\xA1\xD2\xC7\r\nARTIST=\xB9\xD1\xA1\xC3\xE9\xCD\xA7\r\nKEY=F#\r\nVOCAL_CHANNEL=9\r\n",
        );

        assert_eq!(info.code, "SNK5013");
        assert_eq!(info.title, "กาว");
        assert_eq!(info.artist, "นักร้อง");
        assert_eq!(info.key, "F#");
    }

    #[test]
    fn song_info_keeps_values_containing_an_equals_sign() {
        let info = parse_song_info(b"TITLE=a=b\r\nno equals sign here\r\n");

        assert_eq!(info.title, "a=b");
        assert_eq!(info.artist, "");
    }

    #[test]
    fn rejects_a_file_that_is_not_emk() {
        assert!(matches!(
            decode_emk(b"not an emk file"),
            Err(MidiError::InvalidEmk(_))
        ));

        // A file obfuscated with a different key has no signature underneath.
        let mut file = build_emk(&[("MIDI_DATA", b"MThd")]);
        file[0] ^= 0xFF;
        assert!(matches!(decode_emk(&file), Err(MidiError::InvalidEmk(_))));
    }

    #[test]
    fn rejects_a_container_without_a_cursor_part() {
        let (mid, lyr, _) = triplet();
        let file = build_emk(&[("MIDI_DATA", &mid), ("LYRIC_DATA", &lyr)]);

        assert!(matches!(decode_emk(&file), Err(MidiError::InvalidEmk(_))));
    }

    #[test]
    fn rejects_a_part_whose_size_differs_from_the_table() {
        let (mid, lyr, cur) = triplet();
        let mut data = vec![0_u8; FRONT_MATTER];
        data[..FILE_MAGIC.len()].copy_from_slice(FILE_MAGIC);
        let mid_begin = data.len();
        data.extend_from_slice(&compress(&mid));
        let mid_end = data.len();
        let lyr_begin = data.len();
        data.extend_from_slice(&compress(&lyr));
        let lyr_end = data.len();
        let cur_begin = data.len();
        data.extend_from_slice(&compress(&cur));
        let cur_end = data.len();

        for declared in [mid.len() - 1, mid.len() + 1] {
            let entries = vec![
                ("MIDI_DATA".to_owned(), declared, mid_begin, mid_end),
                ("LYRIC_DATA".to_owned(), lyr.len(), lyr_begin, lyr_end),
                ("CURSOR_DATA".to_owned(), cur.len(), cur_begin, cur_end),
            ];
            let file = seal(assemble(data.clone(), &entries));

            assert!(
                matches!(decode_emk(&file), Err(MidiError::InvalidEmk(_))),
                "a part declaring {declared} bytes must be rejected"
            );
        }
    }

    #[test]
    fn rejects_a_corrupted_stream() {
        let (mid, lyr, cur) = triplet();
        let mut file = build_emk(&[("MIDI_DATA", &mid), ("LYRIC_DATA", &lyr), ("CURSOR_DATA", &cur)]);
        // Flip a byte inside the first part's compressed stream.
        let victim = FRONT_MATTER + 4;
        file[victim] ^= 0xFF;

        assert!(matches!(decode_emk(&file), Err(MidiError::InvalidEmk(_))));
    }

    #[test]
    fn rejects_an_unknown_field_type() {
        let (mid, lyr, cur) = triplet();
        let mut data = vec![0_u8; FRONT_MATTER];
        data[..FILE_MAGIC.len()].copy_from_slice(FILE_MAGIC);
        let begin = data.len();
        data.extend_from_slice(&compress(&mid));
        let end = data.len();
        let mut file = assemble(
            data,
            &[("MIDI_DATA".to_owned(), mid.len(), begin, end)],
        );
        // Replace the entry's first field type tag (the part name) with a
        // type the format does not define.
        let table_start = usize::try_from(u64::from_le_bytes(
            file[TABLE_START_OFFSET..TABLE_START_OFFSET + 8]
                .try_into()
                .unwrap(),
        ))
        .unwrap();
        file[table_start + ENTRY_MAGIC.len()] = 0x09;

        assert!(matches!(
            decode_emk(&seal(file)),
            Err(MidiError::InvalidEmk(_))
        ));
        // The unused parts keep the fixture honest about what was dropped.
        assert!(!lyr.is_empty() && !cur.is_empty());
    }

    #[test]
    fn no_truncation_panics_or_decodes_to_different_bytes() {
        let (mid, lyr, cur) = triplet();
        let file = build_emk(&[("MIDI_DATA", &mid), ("LYRIC_DATA", &lyr), ("CURSOR_DATA", &cur)]);

        assert!(matches!(
            decode_emk(&file[..16]),
            Err(MidiError::InvalidEmk(_))
        ));
        for len in 0..file.len() {
            if let Ok(parts) = decode_emk(&file[..len]) {
                assert_eq!(parts.midi, mid, "a {len}-byte prefix decoded differently");
                assert_eq!(parts.lyrics, lyr, "a {len}-byte prefix decoded differently");
                assert_eq!(parts.cursor, cur, "a {len}-byte prefix decoded differently");
            }
        }
    }

    /// Local check with real files: set `KUMA_EMK_ROOT` to a folder holding
    /// `.emk` files (searched recursively), then
    /// `cargo test -p kuma-midi -- --ignored --nocapture real_emk_parse`.
    /// Decodes and loads every file and tallies failures by message, since a
    /// multi-year library has more header variation than a fixture can cover -
    /// this is a survey, not an assertion that every file must load.
    #[test]
    #[ignore]
    fn real_emk_parse() {
        use std::collections::BTreeMap;

        let root = std::env::var("KUMA_EMK_ROOT").expect("set KUMA_EMK_ROOT to a folder of .emk files");
        let mut files = Vec::new();
        let mut pending = vec![std::path::PathBuf::from(root)];
        while let Some(dir) = pending.pop() {
            let Ok(entries) = std::fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    pending.push(path);
                } else if path
                    .extension()
                    .is_some_and(|extension| extension.eq_ignore_ascii_case("emk"))
                {
                    files.push(path);
                }
            }
        }
        files.sort();

        let mut loaded = 0_usize;
        let mut failures: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for path in &files {
            let Ok(bytes) = std::fs::read(path) else {
                failures
                    .entry("file could not be read".to_owned())
                    .or_default()
                    .push(path.display().to_string());
                continue;
            };
            match load_emk(&bytes) {
                Ok(_) => loaded += 1,
                Err(error) => failures
                    .entry(error.to_string())
                    .or_default()
                    .push(path.display().to_string()),
            }
        }

        println!("{} .emk files, {loaded} loaded", files.len());
        for (message, paths) in &failures {
            println!("  {} x {message}", paths.len());
            for path in paths.iter().take(5) {
                println!("      {path}");
            }
        }
    }
}
