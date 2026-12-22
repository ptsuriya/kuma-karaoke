// Ported (with attribution) from a sibling project's MIT-licensed browser-extension content script.
(() => {
  if (window === window.top) return;
  if (!/(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname)) return;
  // WebKit gives Web Audio silence for YouTube's video, so never touch the clip there (ADR-0006).
  if (!navigator.userAgent.includes("Chrome/")) return;

  const SOURCE_IN = "kuma-yt-embed-cmd";
  const SOURCE_OUT = "kuma-yt-embed-status";
  const LOW_HZ = 180, HIGH_HZ = 5500;
  // The same 10 octave bands as the MIDI engine (crates/kuma-audio/src/eq.rs, ui/src/eq.ts).
  const EQ_MAX_DB = 12;
  const EQ_BANDS = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000].map((hz, index, all) => ({
    hz,
    type: index === 0 ? "lowshelf" : index === all.length - 1 ? "highshelf" : "peaking",
    q: 1.41,
  }));
  let ctx = null, source = null, sourceEl = null, killer = null, eq = null, limiter = null;
  let semitones = 0, stretch = null, stretchRequest = null;
  // AI vocal removal. The network runs in the app's page; this frame only cuts the audio into chunks and plays what
  // comes back. Copied from the owner's watch_together extension (ai/worklet.js), as is holdVideo from its content.js.
  const SAMPLE_RATE = 44100; // The model's rate; the browser resamples to the speakers.
  const MAX_HELD_FRAMES = 90, MAX_FRAME_WIDTH = 1600;
  let engine = "classic", aiLink = null, aiNode = null, aiDelay = 0, aiEngaged = false;
  const held = { active: false, video: null, canvas: null, paint: null, frames: [], delay: 0, raf: 0, callback: 0 };

  // Registers the processor through worklet-shim.js; written to run in a worklet scope, so it uses
  // nothing else from this file.
  function aiWorklet() {
    const FADE = 256;

    class KumaAiVocal extends AudioWorkletProcessor {
      constructor(options) {
        super();
        const { chunk, shift, delay } = options.processorOptions;
        this.chunk = chunk;
        this.shift = shift;
        this.delay = delay;
        let size = 1;
        while (size < delay + chunk * 4) size *= 2;
        this.size = size;
        this.mask = size - 1;
        this.dry = [new Float32Array(size), new Float32Array(size)];
        this.wet = [new Float32Array(size), new Float32Array(size)];
        // Which output chunk each slot of the wet ring currently holds; a slot is good only for the chunk it was filled by.
        this.slots = Math.ceil(size / chunk) + 2;
        this.stamps = new Float64Array(this.slots).fill(-1);
        this.pos = 0;
        this.mix = 0;
        this.index = 0;
        this.fill = 0;
        this.pending = [new Float32Array(chunk), new Float32Array(chunk)];
        this.worker = null;
        /** Bumped on every reset; anything the worker sends back from before it is dropped. */
        this.generation = 0;
        this.port.onmessage = (event) => {
          if (event.data?.type === "worker" && event.ports[0]) {
            this.worker = event.ports[0];
            this.worker.onmessage = (message) => this.receive(message.data);
          } else if (event.data?.type === "reset") {
            this.reset();
          }
        };
      }

      reset() {
        this.generation += 1;
        for (const ring of [...this.dry, ...this.wet]) ring.fill(0);
        this.stamps.fill(-1);
        this.pos = 0;
        this.index = 0;
        this.fill = 0;
        this.mix = 0;
      }

      receive(message) {
        if (message?.type !== "out" || message.generation !== this.generation || !(message.left instanceof Float32Array)) return;
        const { index, left, right } = message;
        const start = index * this.chunk - this.shift;
        for (let i = 0; i < left.length; i += 1) {
          const p = start + i;
          if (p < 0) continue;
          this.wet[0][p & this.mask] = left[i];
          this.wet[1][p & this.mask] = right[i];
        }
        this.stamps[index % this.slots] = index;
      }

      /** Whether the worker's result for absolute sample p has arrived. */
      ready(p) {
        if (p < 0) return false;
        const index = Math.floor((p + this.shift) / this.chunk);
        return this.stamps[index % this.slots] === index;
      }

      process(inputs, outputs) {
        const input = inputs[0];
        const output = outputs[0];
        const inL = input?.[0];
        const inR = input?.[1] ?? inL;
        const outL = output[0];
        const outR = output[1] ?? output[0];
        const frames = outL.length;
        for (let i = 0; i < frames; i += 1) {
          const l = inL ? inL[i] : 0;
          const r = inR ? inR[i] : 0;
          const at = this.pos & this.mask;
          this.dry[0][at] = l;
          this.dry[1][at] = r;
          this.pending[0][this.fill] = l;
          this.pending[1][this.fill] = r;
          this.fill += 1;
          if (this.fill === this.chunk) {
            const [left, right] = this.pending;
            this.worker?.postMessage(
              { type: "chunk", index: this.index, generation: this.generation, left, right },
              [left.buffer, right.buffer],
            );
            this.pending = [new Float32Array(this.chunk), new Float32Array(this.chunk)];
            this.index += 1;
            this.fill = 0;
          }

          const p = this.pos - this.delay;
          let left = 0;
          let right = 0;
          if (p >= 0) {
            const slot = p & this.mask;
            // Fade out before a chunk that has not arrived, and back in only once the next FADE samples are all here.
            const now = this.ready(p);
            const target = now && this.ready(p + FADE) ? 1 : 0;
            if (!now) this.mix = 0;
            else if (this.mix < target) this.mix = Math.min(target, this.mix + 1 / FADE);
            else if (this.mix > target) this.mix = Math.max(target, this.mix - 1 / FADE);
            const dryL = this.dry[0][slot];
            const dryR = this.dry[1][slot];
            left = this.mix > 0 ? dryL + (this.wet[0][slot] - dryL) * this.mix : dryL;
            right = this.mix > 0 ? dryR + (this.wet[1][slot] - dryR) * this.mix : dryR;
          }
          outL[i] = left;
          if (outR !== outL) outR[i] = right;
          this.pos += 1;
        }
        return true;
      }
    }

    registerProcessor("kuma-ai-vocal", KumaAiVocal);
  }

  async function ensureAiNode() {
    if (aiNode) return;
    if (!kumaProcessors.has("kuma-ai-vocal")) aiWorklet();
    const { chunk, shift, port } = aiLink;
    // The worker has one chunk's time to answer: a chunk is complete one chunk after it starts, and is due another later.
    aiDelay = shift + 2 * chunk;
    aiNode = kumaProcessorNode(ctx, "kuma-ai-vocal", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: "explicit",
      channelInterpretation: "speakers",
      processorOptions: { chunk, shift, delay: aiDelay },
    });
    aiNode.port.postMessage({ type: "worker" }, [port]);
  }

  // Holds the picture back by as much as the sound, so burned-in lyrics stay on the beat.
  function holdVideo(delayMs) {
    const video = sourceEl;
    if (!video || typeof video.requestVideoFrameCallback !== "function") return;
    held.delay = delayMs;
    if (held.active && held.video === video) return;
    releaseVideo();
    held.active = true;
    held.video = video;
    const canvas = document.createElement("canvas");
    canvas.style.cssText = "position:absolute;pointer-events:none;background:#000;margin:0;padding:0;border:0";
    video.insertAdjacentElement("afterend", canvas);
    held.canvas = canvas;
    held.paint = canvas.getContext("2d", { alpha: false });
    place(video, canvas);
    // Freeze on the current frame rather than flash black while the first held frame comes due.
    try {
      held.paint.drawImage(video, 0, 0, canvas.width, canvas.height);
    } catch {
      // Nothing decoded yet.
    }
    const capture = (_now, meta) => {
      if (!held.active || held.video !== video) return;
      const { width, height } = canvas;
      if (width > 0 && height > 0) {
        const due = meta.expectedDisplayTime + held.delay;
        createImageBitmap(video, { resizeWidth: width, resizeHeight: height, resizeQuality: "low" })
          .then((bitmap) => {
            if (!held.active || held.video !== video) return bitmap.close();
            held.frames.push({ bitmap, due });
            while (held.frames.length > MAX_HELD_FRAMES) held.frames.shift().bitmap.close();
          })
          .catch(() => {});
      }
      held.callback = video.requestVideoFrameCallback(capture);
    };
    held.callback = video.requestVideoFrameCallback(capture);
    const draw = (now) => {
      if (!held.active) return;
      place(video, canvas);
      let shown = null;
      while (held.frames.length > 0 && held.frames[0].due <= now) {
        shown?.bitmap.close();
        shown = held.frames.shift();
      }
      if (shown) {
        held.paint.drawImage(shown.bitmap, 0, 0, canvas.width, canvas.height);
        shown.bitmap.close();
      }
      held.raf = requestAnimationFrame(draw);
    };
    held.raf = requestAnimationFrame(draw);
  }

  function place(video, canvas) {
    const box = `${video.offsetLeft},${video.offsetTop},${video.offsetWidth},${video.offsetHeight}`;
    if (canvas.dataset.box === box || video.offsetWidth === 0 || video.offsetHeight === 0) return;
    canvas.dataset.box = box;
    canvas.style.left = `${video.offsetLeft}px`;
    canvas.style.top = `${video.offsetTop}px`;
    canvas.style.width = `${video.offsetWidth}px`;
    canvas.style.height = `${video.offsetHeight}px`;
    const scale = Math.min(window.devicePixelRatio || 1, MAX_FRAME_WIDTH / video.offsetWidth);
    canvas.width = Math.max(1, Math.round(video.offsetWidth * scale));
    canvas.height = Math.max(1, Math.round(video.offsetHeight * scale));
  }

  function releaseVideo() {
    if (!held.active) return;
    held.active = false;
    cancelAnimationFrame(held.raf);
    if (held.callback) held.video.cancelVideoFrameCallback?.(held.callback);
    for (const frame of held.frames) frame.bitmap.close();
    held.frames = [];
    held.canvas.remove();
    held.canvas = held.paint = held.video = null;
  }

  async function updateHold() {
    const latency = stretch && semitones !== 0 ? (await stretch.latency()) + stretch.kumaLatency : 0;
    // Checked after the await: an ad may have started meanwhile.
    if (aiEngaged) holdVideo((aiDelay / ctx.sampleRate + aiNode.kumaLatency + latency) * 1000);
    else releaseVideo();
  }

  let vocalCut = 0, eqGains = EQ_BANDS.map(() => 0), adPlaying = false;

  function post(type, extra = {}) {
    window.parent.postMessage({ source: SOURCE_OUT, type, ...extra }, "*");
  }

  async function ensureGraph() {
    const video = document.querySelector("video");
    if (!video) throw new Error("no-video");
    // "playback" keeps about four times the audio in reserve of "interactive", so a busy computer or a USB sound
    // card does not crackle. The extra 16 ms is far below what anyone sees against the picture.
    ctx ??= new AudioContext({ latencyHint: "playback", sampleRate: SAMPLE_RATE });
    if (ctx.state !== "running") {
      await Promise.race([ctx.resume(), new Promise((resolve) => setTimeout(resolve, 1500))]);
    }
    // Routing a video into a context that cannot start would silence it.
    if (ctx.state !== "running") throw new Error("audio-blocked");
    if (!killer) killer = buildKiller();
    if (!eq) eq = buildEq();
    if (!limiter) limiter = buildLimiter();
    if (sourceEl !== video) {
      source?.disconnect();
      source = ctx.createMediaElementSource(video);
      sourceEl = video;
    }
    watchAds();
  }

  function ensureStretch() {
    stretchRequest ??= (async () => {
      const node = await kumaStretchNode(ctx);
      await node.configure({ blockMs: 70 });
      await node.start();
      return node;
    })();
    // A blocked worklet may never answer, so give up rather than wait forever.
    return Promise.race([
      stretchRequest,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 5000)),
    ]);
  }

  function buildKiller() {
    const splitter = ctx.createChannelSplitter(2);
    const invert = ctx.createGain(); invert.gain.value = -1;
    const side = ctx.createGain(); side.gain.value = 1.4;
    const sideHigh = ctx.createBiquadFilter(); sideHigh.type = "highpass"; sideHigh.frequency.value = LOW_HZ;
    const sideLow = ctx.createBiquadFilter(); sideLow.type = "lowpass"; sideLow.frequency.value = HIGH_HZ;
    const keep = ctx.createGain();
    const keepLow = ctx.createBiquadFilter(); keepLow.type = "lowpass"; keepLow.frequency.value = LOW_HZ;
    const keepHigh = ctx.createBiquadFilter(); keepHigh.type = "highpass"; keepHigh.frequency.value = HIGH_HZ;
    const dry = ctx.createGain();
    const out = ctx.createGain();
    splitter.connect(side, 0); splitter.connect(invert, 1); invert.connect(side);
    side.connect(sideHigh); sideHigh.connect(sideLow); sideLow.connect(out);
    keep.connect(keepLow); keep.connect(keepHigh); keepLow.connect(out); keepHigh.connect(out);
    dry.connect(out);
    return { splitter, dry, side, keep, out };
  }

  function buildEq() {
    const trim = ctx.createGain();
    let previous = trim;
    const filters = [];
    for (const band of EQ_BANDS) {
      const filter = ctx.createBiquadFilter();
      filter.type = band.type; filter.frequency.value = band.hz;
      // Web Audio shelves ignore Q; peaking bands are one octave wide.
      if (band.type === "peaking") filter.Q.value = band.q;
      previous.connect(filter); filters.push(filter); previous = filter;
    }
    return { trim, filters, input: trim, out: previous };
  }

  function applyEq() {
    eqGains.forEach((gain, index) => { eq.filters[index].gain.value = gain; });
    const boost = Math.max(0, ...eqGains);
    eq.trim.gain.value = 10 ** (-Math.max(0, boost - 4) / 20);
  }

  function toning() {
    return eqGains.some((gain) => gain !== 0);
  }

  function buildLimiter() {
    const node = ctx.createDynamicsCompressor();
    node.threshold.value = -1.5; node.knee.value = 0; node.ratio.value = 20;
    node.attack.value = 0.002; node.release.value = 0.15;
    return node;
  }

  function watchAds() {
    const player = document.querySelector(".html5-video-player");
    if (!player || player.dataset.kumaAdWatch) return;
    player.dataset.kumaAdWatch = "1";
    const update = () => {
      const showing = player.classList.contains("ad-showing") || player.classList.contains("ad-interrupting");
      if (showing === adPlaying) return;
      adPlaying = showing;
      route();
    };
    new MutationObserver(update).observe(player, { attributes: true, attributeFilter: ["class"] });
    update();
  }

  function route() {
    if (!source) return;
    source.disconnect(); killer.out.disconnect(); stretch?.disconnect(); eq.out.disconnect(); limiter.disconnect();
    aiNode?.disconnect();
    const cutting = vocalCut > 0 && !adPlaying;
    const toned = !adPlaying && toning();
    let node = source;
    const useAi = cutting && engine === "ai" && aiNode !== null;
    // Coming back after an ad or an L-R stretch: start the delay line clean rather than replay what it held.
    if (useAi && !aiEngaged) aiNode.port.postMessage({ type: "reset" });
    aiEngaged = useAi;
    if (useAi) {
      source.connect(aiNode);
      node = aiNode;
    } else if (cutting) {
      killer.dry.gain.value = 1 - vocalCut;
      killer.side.gain.value = 1.4 * vocalCut;
      killer.keep.gain.value = vocalCut;
      source.connect(killer.splitter); source.connect(killer.keep); source.connect(killer.dry);
      node = killer.out;
    }
    if (stretch && semitones !== 0 && !adPlaying) {
      stretch.schedule({ active: true, semitones });
      node.connect(stretch);
      node = stretch;
    }
    if (toned) { applyEq(); node.connect(eq.input); node = eq.out; }
    if (node !== source) { node.connect(limiter); node = limiter; }
    node.connect(ctx.destination);
    void updateHold();
  }

  async function apply() {
    const quiet = semitones === 0 && vocalCut === 0 && !toning();
    if (quiet && !source) return post("status", { semitones, vocalCut, eq: eqGains, adPlaying });
    try {
      await ensureGraph();
      let pitchError;
      if (semitones !== 0 && !stretch) {
        try {
          stretch = await ensureStretch();
        } catch (error) {
          // Keep vocal cut and EQ working; only the key stays original.
          pitchError = String((error && error.message) || error);
          semitones = 0;
        }
      }
      let aiError;
      if (engine === "ai" && vocalCut > 0 && aiLink) {
        try {
          await ensureAiNode();
        } catch (error) {
          // The left-right cut carries on.
          aiError = String((error && error.message) || error);
          engine = "classic";
        }
      }
      route();
      post("status", { semitones, vocalCut, eq: eqGains, adPlaying, pitchError, aiError });
    } catch (error) {
      post("error", { message: String(error && error.message || error) });
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const data = event.data;
    if (!data || typeof data !== "object" || data.source !== SOURCE_IN) return;
    if (data.type === "hello") return post("ready");
    if (data.type === "vocals" && Number.isFinite(data.amount)) {
      vocalCut = Math.max(0, Math.min(1, data.amount));
      engine = data.engine === "ai" ? "ai" : "classic";
      return apply();
    }
    if (data.type === "ai-port" && event.ports[0] && Number.isFinite(data.chunk) && Number.isFinite(data.shift)) {
      // A restarted worker brings a new port, so the old node is useless.
      aiNode?.disconnect();
      aiNode = null;
      aiEngaged = false;
      aiLink = { chunk: data.chunk, shift: data.shift, port: event.ports[0] };
      return apply();
    }
    if (data.type === "key" && Number.isFinite(data.semitones)) {
      const wanted = Math.max(-6, Math.min(6, Math.round(data.semitones)));
      // Already shifting: turn the shifter to the new key. Rebuilding the whole path would click at every press.
      if (stretch && source && !adPlaying && semitones !== 0 && wanted !== 0) {
        semitones = wanted;
        stretch.schedule({ active: true, semitones });
        return post("status", { semitones, vocalCut, eq: eqGains, adPlaying });
      }
      semitones = Math.max(-6, Math.min(6, Math.round(data.semitones)));
      return apply();
    }
    if (data.type === "eq") {
      const clamp = (v) => Math.max(-EQ_MAX_DB, Math.min(EQ_MAX_DB, Number.isFinite(v) ? v : 0));
      const gains = Array.isArray(data.gains) ? data.gains : [];
      eqGains = EQ_BANDS.map((_, index) => clamp(gains[index]));
      return apply();
    }
  });

  post("ready");
})();
