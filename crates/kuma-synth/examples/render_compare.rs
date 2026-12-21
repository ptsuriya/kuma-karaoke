//! Renders one MIDI excerpt through several SoundFonts to WAV, to compare them by ear:
//! `cargo run --release -p kuma-synth --example render_compare -- <song.mid> <start_s> <length_s> <out_dir> <a.sf2> [b.sf2 ...]`
use std::{env, fs, io::Write, path::Path};

use kuma_audio::Source;
use kuma_synth::SoundFontSynth;

const RATE: u32 = 44_100;
const BLOCK: usize = 512;

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let mid = fs::read(&args[0]).expect("midi");
    let start: f64 = args[1].parse().expect("start seconds");
    let length: f64 = args[2].parse().expect("length seconds");
    let out_dir = Path::new(&args[3]);
    fs::create_dir_all(out_dir).expect("out dir");
    for sf2 in &args[4..] {
        let song = kuma_midi::load(&mid).expect("song");
        let bytes = fs::read(sf2).expect("sf2");
        let mut synth = SoundFontSynth::new(&bytes, &song, RATE, BLOCK).expect("synth");
        let mut block = vec![0.0f32; BLOCK * 2];
        let skip = (start * RATE as f64) as usize;
        let mut done = 0;
        while done < skip {
            synth.render(&mut block, BLOCK);
            done += BLOCK;
        }
        let total = (length * RATE as f64) as usize;
        let mut samples: Vec<f32> = Vec::with_capacity(total * 2);
        while samples.len() < total * 2 {
            synth.render(&mut block, BLOCK);
            samples.extend_from_slice(&block);
        }
        samples.truncate(total * 2);
        // Same loudness for a fair comparison: scale to an RMS of -23 dBFS, peaks capped.
        let rms = (samples.iter().map(|s| (*s as f64).powi(2)).sum::<f64>() / samples.len() as f64).sqrt();
        let gain = if rms > 0.0 { (0.07 / rms) as f32 } else { 1.0 };
        let name = Path::new(sf2).file_stem().unwrap().to_string_lossy().replace(' ', "_");
        let path = out_dir.join(format!("{name}.wav"));
        let mut file = fs::File::create(&path).expect("wav");
        let data_len = (samples.len() * 2) as u32;
        file.write_all(b"RIFF").unwrap();
        file.write_all(&(36 + data_len).to_le_bytes()).unwrap();
        file.write_all(b"WAVEfmt ").unwrap();
        file.write_all(&16u32.to_le_bytes()).unwrap();
        file.write_all(&1u16.to_le_bytes()).unwrap();
        file.write_all(&2u16.to_le_bytes()).unwrap();
        file.write_all(&RATE.to_le_bytes()).unwrap();
        file.write_all(&(RATE * 4).to_le_bytes()).unwrap();
        file.write_all(&4u16.to_le_bytes()).unwrap();
        file.write_all(&16u16.to_le_bytes()).unwrap();
        file.write_all(b"data").unwrap();
        file.write_all(&data_len.to_le_bytes()).unwrap();
        for s in &samples {
            let v = (s * gain).clamp(-1.0, 1.0);
            file.write_all(&((v * 32767.0) as i16).to_le_bytes()).unwrap();
        }
        println!("{} rms_before={:.4} gain={:.2}", path.display(), rms, gain);
    }
}
