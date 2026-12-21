// The short sound under the "next singer" screen: a rising whoosh, then a
// bright chord. Made with Web Audio, so it needs no file and WebKit plays it.

let context: AudioContext | null = null;

export function playIntroSting(volume: number) {
  try {
    context ??= new AudioContext();
    const ctx = context;
    void ctx.resume();
    const level = Math.max(0, Math.min(1, volume / 100)) ** 2 * 0.5;
    if (level <= 0) return;
    const start = ctx.currentTime + 0.02;
    const out = ctx.createGain();
    out.gain.value = level;
    out.connect(ctx.destination);

    // Whoosh: noise through a band-pass that sweeps up.
    const noise = ctx.createBuffer(1, ctx.sampleRate * 0.8, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    const source = ctx.createBufferSource();
    source.buffer = noise;
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.Q.value = 1.2;
    band.frequency.setValueAtTime(300, start);
    band.frequency.exponentialRampToValueAtTime(5000, start + 0.7);
    const whoosh = ctx.createGain();
    whoosh.gain.setValueAtTime(0.0001, start);
    whoosh.gain.exponentialRampToValueAtTime(0.6, start + 0.55);
    whoosh.gain.exponentialRampToValueAtTime(0.0001, start + 0.8);
    source.connect(band).connect(whoosh).connect(out);
    source.start(start);

    // Chord hit as the card lands: D major, sawtooth, softened by a low-pass.
    const hit = start + 0.7;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(4000, hit);
    filter.frequency.exponentialRampToValueAtTime(600, hit + 1.4);
    const chord = ctx.createGain();
    chord.gain.setValueAtTime(0.0001, hit);
    chord.gain.exponentialRampToValueAtTime(0.35, hit + 0.02);
    chord.gain.exponentialRampToValueAtTime(0.0001, hit + 1.6);
    filter.connect(chord).connect(out);
    for (const freq of [146.83, 293.66, 369.99, 440, 587.33]) {
      for (const detune of [-8, 8]) {
        const osc = ctx.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.value = freq;
        osc.detune.value = detune;
        osc.connect(filter);
        osc.start(hit);
        osc.stop(hit + 1.7);
      }
    }
  } catch {
    // No sound is fine; the screen still shows.
  }
}
