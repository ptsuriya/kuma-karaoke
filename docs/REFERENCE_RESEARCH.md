# Reference Research Summary (R10)

Consolidation of `docs/research/*.md` (R01-R09). Read-only research; no upstream code copied into this repo.

## Classification summary

| Project | Classification | One-line reason | Research |
|---|---|---|---|
| watch_together (`ptsuriya/watch_together`) | Architecture reference (selected libs are Direct dependency) | Reuse patterns only (anon session, RLS-gated Realtime, QR, oEmbed, reconnect); live-only broadcast room model cannot satisfy KUMA durable/idempotent sync. | [watch-together.md](./research/watch-together.md) |
| SysKaraoke (`ThePost10913/syskaraoke-free`) | UI/UX reference only | Functional/UI reference from public docs only; freeware terms forbid modification/reverse engineering/use in another program, so no code/assets reuse. | [syskaraoke-and-mugen.md](./research/syskaraoke-and-mugen.md) |
| Karaoke Mugen (`karaokemugen/karaokemugen-app`) | Architecture reference | Useful player/public/operator and offline queue architecture; MIT app but Electron/Node/mpv/Postgres stack is not a KUMA dependency (no code copied). | [syskaraoke-and-mugen.md](./research/syskaraoke-and-mugen.md) |
| UltraStar Deluxe (USDX) | Algorithm reference | Pitch/scoring/timed-lyric format ideas are useful, but upstream app code is GPL-2.0; implement independently (format spec is separate MIT source). | [usdx-and-performous.md](./research/usdx-and-performous.md) |
| Performous | Algorithm / Architecture reference | Pitch-analysis and scoring/format observations useful; upstream code is GPL-2.0-or-later with mixed per-file notices, so no code reuse/linking. | [usdx-and-performous.md](./research/usdx-and-performous.md) |
| Mixxx | Architecture / Algorithm reference | Dual-deck/master-mix, reader/cache worker split, sync, and transition scheduling inform KUMA design; GPL-2.0-or-later forbids code reuse/linking. | [mixxx.md](./research/mixxx.md) |
| FluidSynth | Direct dependency (dynamic FFI fallback only) | LGPL-2.1-or-later C synth with SF2/SF3 and MIDI-player APIs; only acceptable as a separately packaged, replaceable shared library fallback (no static link/source copy). | [midi-soundfont-engines.md](./research/midi-soundfont-engines.md) |
| SpessaSynth | UI/UX reference only | Useful MIDI/Kar lyric and karaoke UI behavior reference; web/Node/WebAudio app is not KUMA's native Rust engine (no native integration). | [midi-soundfont-engines.md](./research/midi-soundfont-engines.md) |
| rustysynth | Direct dependency (primary SF2 candidate) | Pure-Rust MIT SF2 synth fits Tauri/Rust callback design; SF2-only and drops Text/Lyric meta, so KUMA owns MIDI/lyric timeline. | [midi-soundfont-engines.md](./research/midi-soundfont-engines.md) |
| JUCE | Architecture reference only | Strong audio/plugin framework reference, but AGPLv3-or-commercial terms require explicit user/commercial decision; default is not a dependency. | [juce.md](./research/juce.md) |
| Signalsmith Stretch | Authorized code reuse / Direct dependency (after approval + pin) | MIT C++ pitch/time-stretch fits local-audio tempo/pitch adjustment behind narrow FFI; requires pinned upstream, retained notice, and measured Phase 0 integration. | [dsp-analysis-libs.md](./research/dsp-analysis-libs.md) |
| Essentia | Algorithm reference only (never direct dependency) | Beat/key/onset/melody analysis ideas useful offline, but AGPL-3.0-or-later conflicts with KUMA no-GPL/AGPL guardrail. | [dsp-analysis-libs.md](./research/dsp-analysis-libs.md) |
| aubio | Algorithm reference only (never direct dependency) | Beat/onset/pitch reference ideas useful; GPL-3.0-or-later forbids copy/link. Silence detection is not reliable singer VAD. | [dsp-analysis-libs.md](./research/dsp-analysis-libs.md) |
| basic-pitch (`spotify/basic-pitch`) | Algorithm reference / optional offline model asset | Apache-2.0 AMT model may help offline reference-melody extraction; not real-time and not MVP-critical. | [ai-audio-models.md](./research/ai-audio-models.md) |
| vocal-remover (`tsurumeso/vocal-remover`) | Architecture reference / not recommended for MVP | MIT separation reference only; offline/heavy Python+PyTorch workflow, not needed for MVP scoring/timing. | [ai-audio-models.md](./research/ai-audio-models.md) |
| demucs (`facebookresearch/demucs`) | Architecture reference / not recommended for MVP | MIT separation reference but upstream unmaintained and heavy/offline; possible future backing-track tool only after fork/license/weight review. | [ai-audio-models.md](./research/ai-audio-models.md) |
| CREPE (`marl/crepe`) | Algorithm reference / optional offline model asset | MIT monophonic pitch model useful as benchmark/offline contour extractor; dated stack, not real-time callback work. | [ai-audio-models.md](./research/ai-audio-models.md) |

## Recommended integration strategy

### Confirmed stack (from `docs/PLAN.md` §1)

- **Remote:** Supabase (Postgres + Realtime + Auth) + Vercel. Durable source of truth is Postgres (`song_requests`, `session_events`, per-session `seq`, `UNIQUE(session_id, idempotency_key)`); Realtime is push-hint only and clients catch up via `fetch_events_since(session_id, last_seq)` after reconnect. No custom socket server.
- **Desktop host:** Tauri 2 + Rust. Audio engine in-process Rust (`cpal` output, `symphonia` decode, `rubato` resample, `midly` MIDI parse, `rustysynth` SF2 render, Signalsmith Stretch C++ FFI for local-audio pitch/tempo, `ebur128` loudness, `rtrb`/triple-buffer handoff, `assert_no_alloc` in tests). FluidSynth remains **LGPL-2.1 dynamic FFI fallback only** when SF3/compatibility requires it. Local authoritative state in SQLite (`rusqlite`); LAN server embedded `axum`.
- **Sync placement (ADR-0003):** sync transport runs as TypeScript `@supabase/supabase-js` in host webview (`packages/sync-client`) bridged to Rust via Tauri IPC; durable queue/outbox/last-seen `seq` cursor stay in Rust/SQLite. Fallback: direct PostgREST + Phoenix Realtime protocol from Rust.
- **UI:** React + Vite SPAs with transport interface (`RemoteTransport` supabase-js, `LanTransport` WebSocket to axum). YouTube adapter capabilities are fixed: `sampleAccurate: false`, `mixable: false`, `beatSync: false`; transitions are IFrame volume ramps and status is "best effort".

### Research confirmations

- **R01 watch_together:** confirms reusable *patterns/libs* (`@supabase/supabase-js`, `qrcode.react`, `jsqr`, reconnect/backoff idea, RLS membership pattern, oEmbed preflight, YouTube two-deck UX) but confirms live-only broadcast room state is incompatible with amendment §3. Keep sync durable in Postgres + outbox/cursor.
- **R04 Mixxx:** confirms the architecture split we need (prepared source/deck -> master mixer, worker-side decode/prep, bounded handoff, explicit transition planning). No code reuse (GPL). Reinforces callback rule: no alloc/lock/I/O/log.
- **R05 midi/soundfont:** confirms `rustysynth` as primary SF2 path (MIT, pure Rust) and FluidSynth as dynamic-only fallback for SF3. Confirms critical gaps KUMA must own: `.kar` Text/Lyric bytes (midly/KUMA parser), Thai encoding/Unicode normalization, phrase-end detection, MIDI controller reset on handoff.
- **R07 DSP:** confirms Signalsmith Stretch (MIT) is the only licence-compatible direct stretch candidate; Essentia/aubio are GPL/AGPL reference-only. Confirms KUMA must own beat/key/phrase/VAD decisions and run stretch only on prepared local-audio buffers.
- **R09 Rust/Tauri stack:** confirms cpal/symphonia/rubato/midly/rustysynth/ebur128/rtrb/assert_no_alloc/local-ip-address are permissive and viable source targets (with noted maintenance/feature caveats). Confirms Tauri webview media risks for A08.

### Complications / constraints to carry into implementation

- **rustysynth gaps (R05/R09):** SF2 only (SF3 rejected); discards Text/Lyric meta; no performance/allocation contract; malformed-input panic/resource risk. Mitigation: parse lyrics via `midly` + KUMA timeline; pre-validate/limit untrusted MIDI/SF2; `assert_no_alloc` tests; measure CPU/underruns; keep FluidSynth dynamic fallback boundary.
- **FluidSynth fallback (R05):** LGPL-2.1 obligations require separate replaceable shared library (`.so/.dll/.dylib`), LGPL notice/copy, and ability for user to replace compatible library; no static linking.
- **Tauri webview media (R09, feeds A08):** WKWebView (macOS) and WebView2 (Windows) differ in origin (`tauri://localhost` vs `http://tauri.localhost`/https), media codec/codec-path behavior, autoplay, fullscreen, and local-file access. YouTube IFrame may be affected by origin/referrer/Embed Error 153 behavior; local video must be validated for range requests and muted-sync with external clock. A08 must record working origin/referrer/config per OS; keep local-audio engine as timing authority and treat webview video as best-effort visual sync.
- **midly/assert_no_alloc maintenance (R09):** midly last release 2023-01 (stale but small/Unlicense); assert_no_alloc last release 2021-08 (stable test-only). Pin versions, avoid `midly` `parallel` feature in audio path, and keep replacement path documented.
- **Format gapless caveat (R09):** Symphonia MP4/AAC is not gapless in reviewed matrix; gapless claims/tests must be limited to formats with supported trim metadata (WAV/FLAC/MP3/Vorbis/ALAC as applicable).
- **AI models (R08):** no model weights committed, no realtime inference on callback, no media upload. Offline-only optional helpers behind feature flags.

## Research index

| Slug | File |
|---|---|
| watch-together | [docs/research/watch-together.md](./research/watch-together.md) |
| syskaraoke-and-mugen | [docs/research/syskaraoke-and-mugen.md](./research/syskaraoke-and-mugen.md) |
| usdx-and-performous | [docs/research/usdx-and-performous.md](./research/usdx-and-performous.md) |
| mixxx | [docs/research/mixxx.md](./research/mixxx.md) |
| midi-soundfont-engines | [docs/research/midi-soundfont-engines.md](./research/midi-soundfont-engines.md) |
| juce | [docs/research/juce.md](./research/juce.md) |
| dsp-analysis-libs | [docs/research/dsp-analysis-libs.md](./research/dsp-analysis-libs.md) |
| ai-audio-models | [docs/research/ai-audio-models.md](./research/ai-audio-models.md) |
| rust-audio-stack | [docs/research/rust-audio-stack.md](./research/rust-audio-stack.md) |
