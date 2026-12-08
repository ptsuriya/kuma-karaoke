// Ported (with attribution) from a sibling project's MIT-licensed browser-extension content script.
(() => {
  if (window === window.top) return;
  if (!/(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname)) return;

  const SOURCE_IN = "kuma-yt-embed-cmd";
  const SOURCE_OUT = "kuma-yt-embed-status";
  const LOW_HZ = 180, HIGH_HZ = 5500;
  const EQ_BANDS = [
    { key: "low", type: "lowshelf", hz: 90 },
    { key: "lowMid", type: "peaking", hz: 250, q: 1 },
    { key: "mid", type: "peaking", hz: 1000, q: 0.9 },
    { key: "highMid", type: "peaking", hz: 3000, q: 1 },
    { key: "high", type: "highshelf", hz: 8000 },
  ];
  let ctx = null, source = null, sourceEl = null, killer = null, eq = null, limiter = null;
  let semitones = 0, stretch = null, stretchRequest = null;
  let vocalCut = 0, eqGains = { low: 0, lowMid: 0, mid: 0, highMid: 0, high: 0 }, adPlaying = false;

  function post(type, extra = {}) {
    window.parent.postMessage({ source: SOURCE_OUT, type, ...extra }, "*");
  }

  async function ensureGraph() {
    const video = document.querySelector("video");
    if (!video) throw new Error("no-video");
    ctx ??= new AudioContext({ latencyHint: "interactive" });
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
      const node = await SignalsmithStretch(ctx);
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
    const filters = {};
    for (const band of EQ_BANDS) {
      const filter = ctx.createBiquadFilter();
      filter.type = band.type; filter.frequency.value = band.hz;
      if (band.q) filter.Q.value = band.q;
      previous.connect(filter); filters[band.key] = filter; previous = filter;
    }
    return { trim, filters, input: trim, out: previous };
  }

  function applyEq() {
    for (const band of EQ_BANDS) eq.filters[band.key].gain.value = eqGains[band.key];
    const boost = Math.max(0, ...EQ_BANDS.map((b) => eqGains[b.key]));
    eq.trim.gain.value = 10 ** (-Math.max(0, boost - 4) / 20);
  }

  function toning() {
    return EQ_BANDS.some((b) => eqGains[b.key] !== 0);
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
    const cutting = vocalCut > 0 && !adPlaying;
    const toned = !adPlaying && toning();
    let node = source;
    if (cutting) {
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
      route();
      post("status", { semitones, vocalCut, eq: eqGains, adPlaying, pitchError });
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
      return apply();
    }
    if (data.type === "key" && Number.isFinite(data.semitones)) {
      semitones = Math.max(-6, Math.min(6, Math.round(data.semitones)));
      return apply();
    }
    if (data.type === "eq") {
      const clamp = (v) => Math.max(-8, Math.min(8, Number.isFinite(v) ? v : 0));
      eqGains = { low: clamp(data.low), lowMid: clamp(data.lowMid), mid: clamp(data.mid), highMid: clamp(data.highMid), high: clamp(data.high) };
      return apply();
    }
  });

  post("ready");
})();
