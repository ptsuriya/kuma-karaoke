//! Loader for NCN karaoke song triplets (`.mid`, `.lyr`, and `.cur`).

use encoding_rs::WINDOWS_874;
use midly::Timing;

use crate::{LyricEvent, MidiError, Song, load};

/// One lyric line and its character-level NCN timing.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NcnLine {
    pub text: String,
    pub char_ticks: Vec<u32>,
    pub end_tick: u32,
}

/// A complete song loaded from an NCN file triplet.
#[derive(Debug)]
pub struct NcnSong {
    pub song: Song,
    pub title: String,
    pub artist: String,
    pub key: String,
    pub lines: Vec<NcnLine>,
    /// Trailing body lines with no cursor timing (credits/metadata and
    /// whitespace-only lines). They are dropped from `lines` and
    /// `song.lyrics` rather than shown mistimed.
    pub untimed_tail: Vec<String>,
}

/// At most this many trailing lines may be dropped as untimed credits; a
/// larger shortfall while the last line is still timed means the file is
/// genuinely malformed and is not guessed past this cap.
const MAX_UNTIMED_TAIL_LINES: usize = 3;

/// Loads an NCN karaoke song from its three component files.
pub fn load_ncn(mid: &[u8], lyr: &[u8], cur: &[u8]) -> Result<NcnSong, MidiError> {
    let mut song = load(mid)?;
    let ticks_per_quarter = match song.smf.header.timing {
        Timing::Metrical(ticks) => u64::from(ticks.as_int()),
        Timing::Timecode(_, _) => {
            return Err(MidiError::InvalidNcn(
                "SMPTE MIDI timing is not supported".to_owned(),
            ));
        }
    };

    let lyric_lines = split_lyr_lines(lyr)?;
    let title = decode_windows_874(lyric_lines[0]);
    let artist = decode_windows_874(lyric_lines[1]);
    let key = decode_windows_874(lyric_lines[2]);
    let mut lyric_lines: Vec<&[u8]> = lyric_lines[4..].to_vec();
    let mut untimed_tail: Vec<String> = Vec::new();

    let mut values = read_cursor_values(cur);
    let mut required_values = required_lyric_values(&lyric_lines)?;
    if values.len() < required_values {
        drop_untimed_tail(&mut lyric_lines, &mut untimed_tail, values.len())?;
        required_values = required_lyric_values(&lyric_lines)?;
        if values.len() < required_values {
            return Err(shortfall_error(values.len(), required_values));
        }
    }
    values.truncate(required_values);

    let mut ticks: Vec<u32> = values
        .into_iter()
        .map(|value| scale_tick(value, ticks_per_quarter))
        .collect();
    make_non_decreasing(&mut ticks);

    let mut position = 0;
    let mut lines = Vec::with_capacity(lyric_lines.len());
    let mut clustered_lyrics = Vec::new();
    for raw_line in &lyric_lines {
        let char_count = raw_line.len();
        let next_position = position + char_count;
        let char_ticks = ticks[position..next_position].to_vec();
        let end_tick = ticks[next_position];
        let text = decode_windows_874(raw_line);

        let line_event_start = clustered_lyrics.len();
        append_display_clusters(&mut clustered_lyrics, line_event_start, &text, &char_ticks);
        lines.push(NcnLine {
            text,
            char_ticks,
            end_tick,
        });
        position = next_position + 1;
    }
    song.lyrics = clustered_lyrics;

    Ok(NcnSong {
        song,
        title,
        artist,
        key,
        lines,
        untimed_tail,
    })
}

fn split_lyr_lines(lyr: &[u8]) -> Result<Vec<&[u8]>, MidiError> {
    // A final newline ends the last line; it does not start another one.
    let lyr = lyr.strip_suffix(b"
").unwrap_or(lyr);
    let mut lines: Vec<&[u8]> = lyr
        .split(|byte| *byte == b'\n')
        .map(|line| line.strip_suffix(b"\r").unwrap_or(line))
        .collect();

    while lines.len() > 4 && lines.last().is_some_and(|line| line.is_empty()) {
        lines.pop();
    }
    if lines.len() < 4 {
        return Err(MidiError::InvalidNcn(
            "lyric file must contain title, artist, key, and separator lines".to_owned(),
        ));
    }

    // Line 3 is a separator between the title/artist/key header and the
    // lyric lines that follow it. Real files vary (an empty line, a lone
    // ".", or something else entirely) - its content is never used for
    // anything, so it is never validated, only skipped (lyric lines start
    // at index 4 regardless of what line 3 contains).
    Ok(lines)
}

fn required_lyric_values(lines: &[&[u8]]) -> Result<usize, MidiError> {
    lines
        .iter()
        .try_fold(0_usize, |count, line| {
            count.checked_add(line.len())?.checked_add(1)
        })
        .ok_or_else(|| MidiError::InvalidNcn("lyric timing count overflow".to_owned()))
}

fn shortfall_error(value_count: usize, required: usize) -> MidiError {
    MidiError::InvalidNcn(format!(
        "cursor file has {value_count} values, but lyrics require {required}"
    ))
}

/// A trailing body line is untimed when it holds nothing but ASCII whitespace
/// and/or the DOS EOF byte `0x1a` (real files commonly end a lone `\x1a`
/// line). Such lines carry no cursor timing and are dropped from the display.
fn is_untimed_blank(line: &[u8]) -> bool {
    line.iter()
        .all(|byte| byte.is_ascii_whitespace() || *byte == 0x1a)
}

/// Reconciles a cursor shortfall caused by untimed trailer lines. The
/// shortest trailing suffix of lines that covers the shortfall is dropped,
/// as long as it is no longer than `MAX_UNTIMED_TAIL_LINES`; a longer one is
/// a genuine malformation and is not guessed at, and so is a shortfall that
/// would leave no timed line.
///
/// The cursor may run out part-way through the first dropped line: about
/// 28,000 songs of the real library end in credit lines ("Convert by ...",
/// a phone number, "members only") that a converter timed only partly. That
/// line is dropped whole, with its stray values, rather than shown half
/// timed. Timed lines are never shifted or have tick values invented.
fn drop_untimed_tail(
    lines: &mut Vec<&[u8]>,
    untimed_tail: &mut Vec<String>,
    value_count: usize,
) -> Result<(), MidiError> {
    let mut removed: Vec<String> = Vec::new();

    while let Some(last) = lines.last() {
        if !is_untimed_blank(last) {
            break;
        }
        removed.push(decode_windows_874(last));
        lines.pop();
    }

    let required = required_lyric_values(lines)?;
    if value_count < required {
        let shortfall = required - value_count;
        let mut running = 0_usize;
        let mut count = 0_usize;
        while count < lines.len() && running < shortfall {
            let line = lines[lines.len() - 1 - count];
            running += line.len() + 1;
            count += 1;
        }
        // Dropping every line would leave a song with no timed lyrics at all.
        if running < shortfall || count > MAX_UNTIMED_TAIL_LINES || count == lines.len() {
            return Err(shortfall_error(value_count, required));
        }
        for _ in 0..count {
            let line = lines.pop().expect("count is within bounds");
            removed.push(decode_windows_874(line));
        }
    }

    removed.reverse();
    untimed_tail.extend(removed);
    Ok(())
}

fn decode_windows_874(bytes: &[u8]) -> String {
    WINDOWS_874
        .decode_without_bom_handling(bytes)
        .0
        .into_owned()
}

/// `0xFFFF` is NOT a universal end-of-data terminator to strip: surveying the
/// real NCN library (see the `real_songs_parse` test in
/// `apps/desktop/src-tauri/src/player.rs`) showed that the overwhelming
/// majority of "cursor file has N values, but lyrics require N+1" failures
/// were off by exactly one value, because the last lyric line's own end-tick
/// is commonly encoded AS `0xFFFF` itself (meaning "holds to the very end of
/// the song," not "stop reading here"). Treating every `0xFFFF` as a value
/// to drop silently discarded that last required value. Any trailing
/// garbage bytes beyond what a song's lyrics actually require are harmless
/// either way, since the caller truncates to exactly `required_values`.
///
/// Observed real-library trait (not a guess): many `.cur` files have an odd
/// byte length ending in a lone `0xFF`. This is the final required cursor
/// value `0xFFFF` split across the file boundary (low byte present, high byte
/// implied), not corruption, so an odd trailing byte is completed as one more
/// `0xFFFF` value. This is consistent with the whole-value `0xFFFF` "hold to
/// the end of the song" handling described above.
#[allow(clippy::chunks_exact_to_as_chunks)]
fn read_cursor_values(cur: &[u8]) -> Vec<u16> {
    let mut values: Vec<u16> = cur
        .chunks_exact(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .collect();
    if cur.len() % 2 == 1 {
        values.push(u16::MAX);
    }
    values
}

fn scale_tick(value: u16, ticks_per_quarter: u64) -> u32 {
    (u64::from(value) * ticks_per_quarter / 24) as u32
}

fn make_non_decreasing(ticks: &mut [u32]) {
    for index in 1..ticks.len() {
        if ticks[index] >= ticks[index - 1] {
            continue;
        }

        if index < 2 || ticks[index] >= ticks[index - 2] {
            ticks[index - 1] = ticks[index];
        } else {
            ticks[index] = ticks[index - 1];
        }
    }
}

fn append_display_clusters(
    events: &mut Vec<LyricEvent>,
    line_event_start: usize,
    text: &str,
    ticks: &[u32],
) {
    for (character, tick) in text.chars().zip(ticks.iter().copied()) {
        if is_thai_combining_mark(character) && events.len() > line_event_start {
            if let Some(previous) = events.last_mut() {
                previous.text.push(character);
                continue;
            }
        }

        events.push(LyricEvent {
            tick,
            text: character.to_string(),
        });
    }
}

fn is_thai_combining_mark(character: char) -> bool {
    matches!(
        character,
        '\u{0E31}' | '\u{0E34}'..='\u{0E3A}' | '\u{0E47}'..='\u{0E4E}'
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use midly::{
        Format, Fps, Header, Smf, TrackEvent, TrackEventKind,
        num::{u15, u28},
    };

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

    #[test]
    fn decodes_windows_874_metadata_and_lyrics() {
        let lyrics = b"\xCA\xD8\xA2\xCA\xD1\xB9\xB5\xEC\r\n\xB9\xD1\xA1\xC3\xE9\xCD\xA7\r\nC\r\n\r\n\xA1\xD2\xC7\r\n";
        let loaded = load_ncn(&midi(480), lyrics, &cursor(&[0, 1, 2, 3])).unwrap();

        assert_eq!(loaded.title, "สุขสันต์");
        assert_eq!(loaded.artist, "นักร้อง");
        assert_eq!(loaded.key, "C");
        assert_eq!(loaded.lines[0].text, "กาว");
    }

    #[test]
    fn scales_cursor_units_at_120_and_960_ticks_per_quarter() {
        let lyrics = b"T\nA\nK\n\nx";

        let at_120 = load_ncn(&midi(120), lyrics, &cursor(&[24, 48])).unwrap();
        let at_960 = load_ncn(&midi(960), lyrics, &cursor(&[24, 48])).unwrap();

        assert_eq!(at_120.lines[0].char_ticks, vec![120]);
        assert_eq!(at_120.lines[0].end_tick, 240);
        assert_eq!(at_960.lines[0].char_ticks, vec![960]);
        assert_eq!(at_960.lines[0].end_tick, 1_920);
    }

    #[test]
    fn repairs_an_isolated_forward_spike() {
        let loaded = load_ncn(&midi(120), b"T\nA\nK\n\nabc", &cursor(&[1, 5, 3, 6])).unwrap();

        assert_eq!(loaded.lines[0].char_ticks, vec![5, 15, 15]);
        assert_eq!(loaded.lines[0].end_tick, 30);
    }

    #[test]
    fn clamps_a_genuine_backward_step() {
        let loaded = load_ncn(&midi(120), b"T\nA\nK\n\nabc", &cursor(&[5, 10, 2, 11])).unwrap();

        assert_eq!(loaded.lines[0].char_ticks, vec![25, 50, 50]);
        assert_eq!(loaded.lines[0].end_tick, 55);
    }

    #[test]
    fn groups_thai_combining_marks_at_the_base_character_tick() {
        // กิ่ = ก followed by U+0E34 and U+0E48 in Windows-874.
        let loaded = load_ncn(
            &midi(120),
            b"T\nA\nK\n\n\xA1\xD4\xE8\xC1",
            &cursor(&[2, 3, 4, 5, 6]),
        )
        .unwrap();

        assert_eq!(loaded.lines[0].text, "กิ่ม");
        assert_eq!(
            loaded.song.lyrics,
            vec![
                LyricEvent {
                    tick: 10,
                    text: "กิ่".to_owned(),
                },
                LyricEvent {
                    tick: 25,
                    text: "ม".to_owned(),
                },
            ]
        );
        assert_eq!(
            crate::current_lyrics_at(&loaded.song, 10, 1)[0].text,
            "กิ่"
        );
    }

    #[test]
    fn rejects_too_few_cursor_values() {
        let error = load_ncn(&midi(120), b"T\nA\nK\n\nabc", &cursor(&[1, 2, 3]))
            .expect_err("the line also needs an end value");

        assert!(matches!(error, MidiError::InvalidNcn(_)));
    }

    #[test]
    fn rejects_malformed_inputs_without_panicking() {
        assert!(matches!(
            load_ncn(b"not midi", b"T\nA\nK\n\n", &[]),
            Err(MidiError::InvalidSmf(_))
        ));
        assert!(matches!(
            load_ncn(&midi(120), b"missing headers", &[]),
            Err(MidiError::InvalidNcn(_))
        ));

        let smf = Smf {
            header: Header::new(Format::SingleTrack, Timing::Timecode(Fps::Fps25, 40)),
            tracks: vec![vec![TrackEvent {
                delta: u28::new(0),
                kind: TrackEventKind::Meta(midly::MetaMessage::EndOfTrack),
            }]],
        };
        let mut timecode_midi = Vec::new();
        smf.write_std(&mut timecode_midi).expect("fixture writes");
        assert!(matches!(
            load_ncn(&timecode_midi, b"T\nA\nK\n\n", &[]),
            Err(MidiError::InvalidNcn(_))
        ));
    }

    #[test]
    fn rejects_a_three_line_header_with_a_final_newline() {
        assert!(matches!(
            load_ncn(&midi(120), b"T
A
K
", &[]),
            Err(MidiError::InvalidNcn(_))
        ));
    }

    #[test]
    fn ignores_trailing_values_and_an_odd_byte_beyond_what_is_required() {
        let mut cur = cursor(&[1, 2, 99, u16::MAX, 7]);
        cur.push(0xAA);
        let loaded = load_ncn(&midi(120), b"T\nA\nK\n\nx", &cur).unwrap();

        assert_eq!(loaded.lines[0].char_ticks, vec![5]);
        assert_eq!(loaded.lines[0].end_tick, 10);
    }

    #[test]
    fn a_final_0xffff_value_supplies_the_last_line_end_tick() {
        // The real NCN library commonly encodes "this line holds until the
        // very end of the song" as 0xFFFF in the last required cursor slot,
        // rather than a timed value - it must not be read as a terminator
        // and silently dropped, leaving the file one value short.
        let loaded = load_ncn(&midi(120), b"T\nA\nK\n\nx", &cursor(&[1, u16::MAX])).unwrap();

        assert_eq!(loaded.lines[0].char_ticks, vec![5]);
        assert_eq!(loaded.lines[0].end_tick, scale_tick(u16::MAX, 120));
    }

    #[test]
    fn keeps_middle_empty_lines_and_discards_trailing_empty_lines() {
        let loaded = load_ncn(
            &midi(120),
            b"T\nA\nK\n\na\n\nb\n\n",
            &cursor(&[1, 2, 3, 4, 5]),
        )
        .unwrap();

        assert_eq!(
            loaded
                .lines
                .iter()
                .map(|line| line.text.as_str())
                .collect::<Vec<_>>(),
            vec!["a", "", "b"]
        );
    }

    #[test]
    fn completes_an_odd_length_cursor_file_with_a_final_ffff_value() {
        // A lone trailing 0xFF is the low byte of the final required 0xFFFF.
        let mut cur = cursor(&[1]);
        cur.push(0xFF);

        assert_eq!(read_cursor_values(&cur), vec![1, u16::MAX]);

        let loaded = load_ncn(&midi(120), b"T\nA\nK\n\nx", &cur).unwrap();
        assert_eq!(loaded.lines[0].char_ticks, vec![5]);
        assert_eq!(loaded.lines[0].end_tick, scale_tick(u16::MAX, 120));
    }

    #[test]
    fn drops_a_trailing_credit_only_line_as_untimed() {
        let loaded = load_ncn(
            &midi(120),
            b"T\nA\nK\n\nab\nMusic_By_Test",
            &cursor(&[1, 2, 3]),
        )
        .unwrap();

        assert_eq!(loaded.lines.len(), 1);
        assert_eq!(loaded.lines[0].text, "ab");
        assert_eq!(loaded.untimed_tail, vec!["Music_By_Test".to_owned()]);
        assert!(loaded.song.lyrics.iter().all(|event| event.text != "M"));
    }

    #[test]
    fn drops_a_trailing_whitespace_and_eof_line_as_untimed() {
        let loaded = load_ncn(
            &midi(120),
            b"T\nA\nK\n\nab\n \x1a",
            &cursor(&[1, 2, 3]),
        )
        .unwrap();

        assert_eq!(loaded.lines.len(), 1);
        assert_eq!(loaded.lines[0].text, "ab");
        assert_eq!(loaded.untimed_tail, vec![" \u{1a}".to_owned()]);
    }

    #[test]
    fn drops_a_partly_timed_trailing_credit_line() {
        // "ab" needs 3 values and the credit line 5; the cursor stops two
        // values into the credit line.
        let loaded = load_ncn(
            &midi(120),
            b"T\nA\nK\n\nab\nCred",
            &cursor(&[1, 2, 3, 4, 5]),
        )
        .unwrap();

        assert_eq!(loaded.lines.len(), 1);
        assert_eq!(loaded.lines[0].text, "ab");
        assert_eq!(loaded.lines[0].end_tick, scale_tick(3, 120));
        assert_eq!(loaded.untimed_tail, vec!["Cred".to_owned()]);
    }

    #[test]
    fn drops_up_to_three_lines_when_the_cursor_stops_mid_line() {
        let loaded = load_ncn(
            &midi(120),
            b"T\nA\nK\n\nab\nxy\nmembers\n04-1234",
            &cursor(&[1, 2, 3, 4]),
        )
        .unwrap();

        assert_eq!(loaded.lines.len(), 1);
        assert_eq!(
            loaded.untimed_tail,
            vec!["xy".to_owned(), "members".to_owned(), "04-1234".to_owned()]
        );
    }

    #[test]
    fn rejects_a_mid_line_shortfall_that_reaches_a_fourth_trailing_line() {
        let error = load_ncn(
            &midi(120),
            b"T\nA\nK\n\nab\nxy\nc\nd\ne",
            &cursor(&[1, 2, 3, 4]),
        )
        .expect_err("more than three untimed trailing lines must not be guessed");

        assert!(matches!(error, MidiError::InvalidNcn(_)));
    }

    #[test]
    fn rejects_a_shortfall_that_reaches_a_fourth_trailing_line() {
        let error = load_ncn(
            &midi(120),
            b"T\nA\nK\n\nx\na\nb\nc\nd",
            &cursor(&[1, 2]),
        )
        .expect_err("more than three untimed trailing lines must not be guessed");

        assert!(matches!(error, MidiError::InvalidNcn(_)));
    }
}
