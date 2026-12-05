//! Audio thread and playback.

use std::{
    fs,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::SystemTime,
};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use kuma_audio::Source;
use kuma_midi::Song;
use kuma_synth::{SoundFont, SoundFontSynth, load_sound_font};

pub(crate) const BLOCK_FRAMES: usize = 512;

pub(crate) struct Playback {
    // Dropping the stream stops audio.
    _stream: cpal::Stream,
}

pub(crate) enum Command {
    Play {
        soundfont: Arc<SoundFont>,
        song: Box<Song>,
        frames: Arc<AtomicU64>,
        failed: Arc<AtomicBool>,
        reply: mpsc::Sender<Result<(u32, bool), String>>,
    },
    Stop,
}

pub(crate) struct Current {
    pub(crate) frames: Arc<AtomicU64>,
    pub(crate) failed: Arc<AtomicBool>,
    pub(crate) sample_rate: u32,
}

/// Owns the audio thread. `cpal::Stream` never leaves that thread.
pub struct Player {
    pub(crate) commands: Mutex<mpsc::Sender<Command>>,
    pub(crate) current: Mutex<Option<Current>>,
    // The last parsed SoundFont, keyed by path and modification time.
    soundfont: Mutex<Option<(String, SystemTime, Arc<SoundFont>)>>,
}

impl Player {
    pub(crate) fn sound_font(&self, path: &str) -> Result<Arc<SoundFont>, String> {
        let error = |e| format!("cannot read SoundFont: {e}");
        let modified = fs::metadata(path)
            .and_then(|m| m.modified())
            .map_err(error)?;
        let mut cache = self.soundfont.lock().map_err(|e| e.to_string())?;
        if let Some((cached, time, font)) = cache.as_ref()
            && cached == path
            && *time == modified
        {
            return Ok(font.clone());
        }
        *cache = None;
        let font = load_sound_font(&fs::read(path).map_err(error)?).map_err(|e| e.to_string())?;
        *cache = Some((path.to_owned(), modified, font.clone()));
        Ok(font)
    }
}

impl Default for Player {
    fn default() -> Self {
        let (sender, receiver) = mpsc::channel();
        thread::spawn(move || {
            let mut playback: Option<Playback> = None;
            for command in receiver {
                drop(playback.take());
                if let Command::Play {
                    soundfont,
                    song,
                    frames,
                    failed,
                    reply,
                } = command
                {
                    let result = start(&soundfont, &song, frames, failed).map(|(started, rate, pitch_applied)| {
                        playback = Some(started);
                        (rate, pitch_applied)
                    });
                    let _ = reply.send(result);
                }
            }
        });
        Self {
            commands: Mutex::new(sender),
            current: Mutex::new(None),
            soundfont: Mutex::new(None),
        }
    }
}

pub(crate) fn start(
    soundfont: &Arc<SoundFont>,
    song: &Song,
    frames: Arc<AtomicU64>,
    failed: Arc<AtomicBool>,
) -> Result<(Playback, u32, bool), String> {
    let device = cpal::default_host()
        .default_output_device()
        .ok_or("no audio output device")?;
    let supported = device.default_output_config().map_err(|e| e.to_string())?;
    let format = supported.sample_format();
    let config: cpal::StreamConfig = supported.into();
    let rate = config.sample_rate.0;
    let synth = SoundFontSynth::with_sound_font(soundfont, song, rate, BLOCK_FRAMES)
        .map_err(|e| e.to_string())?;
    let pitch_applied = !synth.used_original_bytes();

    let stream = match format {
        cpal::SampleFormat::F32 => build::<f32>(&device, &config, synth, frames, failed),
        cpal::SampleFormat::I16 => build::<i16>(&device, &config, synth, frames, failed),
        other => return Err(format!("unsupported output format {other}")),
    }?;
    stream.play().map_err(|e| e.to_string())?;
    Ok((Playback { _stream: stream }, rate, pitch_applied))
}

pub(crate) fn build<T: cpal::SizedSample + cpal::FromSample<f32>>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    mut synth: SoundFontSynth,
    frames: Arc<AtomicU64>,
    failed: Arc<AtomicBool>,
) -> Result<cpal::Stream, String> {
    let channels = usize::from(config.channels);
    let mut stereo = [0.0_f32; BLOCK_FRAMES * 2];
    device
        .build_output_stream(
            config,
            // Audio callback: no allocation, locks, I/O or logging.
            move |out: &mut [T], _| {
                for block in out.chunks_mut(BLOCK_FRAMES * channels) {
                    let count = block.len() / channels;
                    synth.render(&mut stereo[..count * 2], count);
                    for (index, frame) in block.chunks_mut(channels).enumerate() {
                        let left = stereo[index * 2];
                        let right = stereo[index * 2 + 1];
                        for (channel, sample) in frame.iter_mut().enumerate() {
                            let value = match (channels, channel) {
                                (1, _) => (left + right) * 0.5,
                                (_, 0) => left,
                                (_, 1) => right,
                                _ => 0.0,
                            };
                            *sample = T::from_sample(value);
                        }
                    }
                    frames.fetch_add(count as u64, Ordering::Relaxed);
                }
            },
            // No I/O here either: the UI picks the flag up while polling.
            move |_| failed.store(true, Ordering::Relaxed),
            None,
        )
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::player::catalog::{list_songs_inner as list_songs, song_path};
    use kuma_midi::load_ncn;
    use std::{fs, path::PathBuf, thread};

    /// Local check with real files: set KUMA_NCN_ROOT and KUMA_SOUNDFONT,
    /// then `cargo test -p kuma-desktop -- --ignored --nocapture
    /// real_songs_render_and_reach_the_audio_device`. Renders a bounded
    /// sample (not the whole ~71k-song library - that would take far too
    /// long at even a modest per-song render cost) and plays the first one
    /// briefly on the real output device.
    #[test]
    #[ignore]
    fn real_songs_render_and_reach_the_audio_device() {
        const SAMPLE_SIZE: usize = 25;

        let root = std::env::var("KUMA_NCN_ROOT").unwrap();
        let path = std::env::var("KUMA_SOUNDFONT").unwrap();
        let player = Player::default();
        let started = std::time::Instant::now();
        let font = player.sound_font(&path).unwrap();
        println!("soundfont load {:?}", started.elapsed());
        let songs = list_songs(root.clone()).unwrap();
        let root = PathBuf::from(root);
        let sample: Vec<_> = songs
            .iter()
            .step_by((songs.len() / SAMPLE_SIZE).max(1))
            .take(SAMPLE_SIZE)
            .collect();

        let (mut silent, mut slowest, mut parse_failures) = (0, 0.0_f64, 0);
        let mut first_playable = None;
        for entry in &sample {
            let read = |kind, ext| {
                fs::read(song_path(&root, kind, &entry.folder, &entry.id, ext)).unwrap()
            };
            let Ok(ncn) = load_ncn(&read("SONG", "mid"), &read("LYRICS", "lyr"), &read("CURSOR", "cur"))
            else {
                parse_failures += 1;
                continue;
            };
            let mut synth =
                SoundFontSynth::with_sound_font(&font, &ncn.song, 48_000, BLOCK_FRAMES).unwrap();
            let mut block = [0.0_f32; BLOCK_FRAMES * 2];
            let mut peak = 0.0_f32;
            let clock = std::time::Instant::now();
            // The first 10 seconds of audio.
            for _ in 0..(10 * 48_000 / BLOCK_FRAMES) {
                synth.render(&mut block, BLOCK_FRAMES);
                peak = block.iter().fold(peak, |p, s| p.max(s.abs()));
            }
            slowest = slowest.max(clock.elapsed().as_secs_f64() / 10.0);
            silent += usize::from(peak == 0.0);
            first_playable.get_or_insert(*entry);
        }
        println!(
            "sample {} parse_failures {parse_failures} silent {silent} worst render load {slowest:.3}",
            sample.len()
        );

        let entry = first_playable.expect("at least one sampled song should parse");
        let read = |kind, ext| {
            fs::read(song_path(&root, kind, &entry.folder, &entry.id, ext)).unwrap()
        };
        let ncn = load_ncn(
            &read("SONG", "mid"),
            &read("LYRICS", "lyr"),
            &read("CURSOR", "cur"),
        )
        .unwrap();
        let frames = Arc::new(AtomicU64::new(0));
        let (_playback, rate, _pitch_applied) =
            start(&font, &ncn.song, frames.clone(), Arc::default()).unwrap();
        thread::sleep(std::time::Duration::from_secs(2));
        let seconds = frames.load(Ordering::Relaxed) as f64 / f64::from(rate);
        println!("device rate {rate}, rendered {seconds:.2}s in 2s");
        assert!(seconds > 1.0);
    }
}
