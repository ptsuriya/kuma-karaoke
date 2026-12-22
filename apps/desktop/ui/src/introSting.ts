// The hit under the "pass the mic" screen: two quick drum hits, then a big one
// with brass and a crash that rings out, about two seconds in all. Made with Web Audio, so it
// needs no file. It plays over music, so it is mostly drums and open fifths,
// which do not clash with the song's key.

/** When the big hit lands, in seconds; the avatar pops at the same moment (App.css). */
const BIG = 0.3;

/** Draws the sting into any audio context, so it can also be rendered to a file. */
export function scheduleSting(ctx: BaseAudioContext, start: number, level: number) {
  const out = ctx.createGain();
  out.gain.value = level;
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -14;
  glue.ratio.value = 6;
  glue.attack.value = 0.002;
  glue.release.value = 0.12;
  // Rounds the peaks off, so the hit is loud without clipping the speakers.
  const limit = ctx.createWaveShaper();
  limit.curve = Float32Array.from({ length: 1025 }, (_, i) => 0.9 * Math.tanh((i / 512 - 1) * 1.6));
  glue.connect(limit).connect(out).connect(ctx.destination);

  const noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 2), ctx.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;

  const burst = (at: number, length: number, gain: number, type: BiquadFilterType, frequency: number) => {
    const source = ctx.createBufferSource();
    source.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(gain, at);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    source.connect(filter).connect(envelope).connect(glue);
    source.start(at);
    source.stop(at + length);
  };
  const drum = (at: number, gain: number, from: number, to: number, length: number) => {
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + 0.12);
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(gain, at);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(envelope).connect(glue);
    osc.start(at);
    osc.stop(at + length);
  };
  const brass = (at: number, gain: number, length: number, notes: number[]) => {
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(900, at);
    filter.frequency.exponentialRampToValueAtTime(6500, at + 0.05);
    filter.frequency.exponentialRampToValueAtTime(1800, at + length);
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(gain, at + 0.012);
    envelope.gain.setValueAtTime(gain, at + length * 0.45);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    filter.connect(envelope).connect(glue);
    for (const note of notes) {
      for (const detune of [-9, 0, 9]) {
        const osc = ctx.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.value = note;
        osc.detune.value = detune;
        osc.connect(filter);
        osc.start(at);
        osc.stop(at + length);
      }
    }
  };

  // "Da-da-DAAN": D and A only.
  for (const at of [start, start + 0.15]) {
    drum(at, 1.2, 170, 70, 0.14);
    burst(at, 0.12, 0.8, "highpass", 1800);
    brass(at, 0.16, 0.13, [146.83, 220, 293.66]);
  }
  const big = start + BIG;
  drum(big, 1.3, 190, 42, 0.8);
  burst(big, 0.2, 0.8, "bandpass", 1500);
  burst(big, 1.9, 0.4, "highpass", 4500);
  brass(big, 0.16, 1.5, [73.42, 146.83, 220, 293.66, 440, 587.33]);
}

let context: AudioContext | null = null;

export function playIntroSting(volume: number) {
  const level = Math.max(0, Math.min(1, volume / 100)) ** 2;
  if (level <= 0) return;
  try {
    context ??= new AudioContext();
    const ctx = context;
    void ctx.resume().then(() => scheduleSting(ctx, ctx.currentTime + 0.02, level));
  } catch {
    // No sound is fine; the screen still shows.
  }
}
