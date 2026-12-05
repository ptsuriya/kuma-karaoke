# R02 — SysKaraoke and Karaoke Mugen research

Research date: 2026-12-05. This note separates a constrained public-document
review of SysKaraoke from normal open-source research of Karaoke Mugen. No
binary was downloaded, run, decompiled, or reverse engineered; no source was
copied into KUMA.

## SysKaraoke

### Upstream URL + commit/tag + date

- Upstream: <https://github.com/ThePost10913/syskaraoke-free> and its public
  [README](https://github.com/ThePost10913/syskaraoke-free#readme).
- Reference observed: public `main` documentation on 2026-12-05. The public
  repository page shows six commits, but this ticket intentionally did **not**
  inspect implementation history, source, releases, binaries, or assets; no
  commit SHA or release tag is asserted.
- Scope: public README, public licence text, and the README-linked public
  documentation/screenshots only. This is a **functional/UI reference only; no
  code reuse** review.

### Relevant features/files

The only material reviewed was public documentation, not implementation files:

| Public item | Observed functional/UI lesson for KUMA |
| --- | --- |
| [README](https://github.com/ThePost10913/syskaraoke-free#readme) | Windows MIDI karaoke supports NCN/EMK catalogues, `SONG.DBF` indexing, search by code/title/artist/lyrics, BPM labels, a second-screen lyric/queue display, per-instrument mixer controls, user-provided SF2, QR song requests, and keyboard-oriented controls. |
| [README — mobile/TV section](https://github.com/ThePost10913/syskaraoke-free#-mobile--tv) | The mobile/TV description suggests useful public UX: pre-play key/tempo choice, an obvious current-song speed comparison, individual request limits, PIN/QR entry, administrator controls, and portrait/landscape plus light/dark layouts. |
| [README — privacy section](https://github.com/ThePost10913/syskaraoke-free#-privacy) | Use explicit consent language for optional telemetry and make update checks/feedback behavior visible to the user. |
| [README — PC installation](https://github.com/ThePost10913/syskaraoke-free#-pc) | For a desktop onboarding flow, explain where user-owned SoundFonts live and make LAN request access an explicit opt-in. |

No SysKaraoke source, executable, package manifest, network protocol, or
proprietary asset was inspected. The table is therefore a product-observation
inventory, not an implementation inventory.

### Reusable libs/modules/algorithms

None. Public docs do not establish the implementation, licence, provenance, or
real-time behavior of any library/module/algorithm, and the upstream terms
forbid using any part of the software in another program. KUMA may independently
design similar *user-visible* flows (second screen, QR request, per-user limits,
key/tempo picker and admin controls) from its own requirements and tests.

### License

The upstream [LICENSE.txt](https://github.com/ThePost10913/syskaraoke-free/blob/main/LICENSE.txt)
is a freeware distribution agreement, **not** an open-source licence. It permits
free use and redistribution only of original unmodified Release files, while
explicitly prohibiting modification, reverse engineering, and use of any part in
another program. Consequently there is no authorization to copy or reuse code,
assets, binaries, algorithms, or protocol behavior from SysKaraoke.

### Maintenance status

The public repository presents a free Windows/Android product, links users to
GitHub Releases, and documents in-app update checks. The page displays only six
commits, and this constrained review did not inspect release history or source
activity. That is insufficient evidence to rate its maintenance cadence or
security support; KUMA must not make it a runtime dependency.

### macOS ARM64 + Windows x64 compatibility

- **Windows x64:** the README explicitly lists Windows 10/11 64-bit setup
  files. This is product-distribution evidence only, not compatibility evidence
  for a reusable component.
- **macOS ARM64:** the reviewed public docs list Windows PC and Android/mobile
  or TV targets, but no macOS build or support claim. Treat macOS ARM64 support
  as unverified/unsupported for planning purposes.
- KUMA can apply the *UX observations* on both target platforms because it will
  implement them itself; SysKaraoke supplies no cross-platform dependency.

### Runtime deps

Only documented end-user inputs/services are known: NCN/EMK song collections,
`Data/SONG.DBF`, user-owned `.sf2` SoundFonts, optional same-Wi-Fi QR requests,
and (on mobile) local folders or SD storage. Executable/framework/audio-driver
dependencies were deliberately not investigated, so none may be adopted.

### Latency/perf notes

The public feature descriptions imply responsive local MIDI/SF2 playback,
second-display lyric output, and LAN requests, but publish no buffer size,
callback, clocking, jitter, CPU, or latency data. Do not infer real-time safety
or gapless behavior. KUMA's own native engine must meet the project rule that
its audio callback allocates, locks, performs I/O, and logs nothing; benchmark
its dual-display and LAN-request behavior separately on macOS ARM64 and Windows
x64.

### Integration complexity

**Low as a design reference; prohibited as an integration.** Translating the
documented flows into KUMA UI is ordinary product work, but trying to integrate
the program, assets, formats beyond documented user inputs, or hidden protocol
would be unauthorized and would conflict with KUMA's Tauri/Rust architecture.

### Known limitations

- No authorization for code, binary, asset, or algorithm reuse; the licence
  specifically forbids modification, reverse engineering, and using a part in
  another program.
- Documentation-only evidence cannot establish file-format parsing semantics,
  MIDI/SF2 accuracy, audio latency, security of LAN requests, or accessibility.
- It does not provide a documented macOS ARM64 product path.
- Its stated requirement that users own their songs and SoundFonts reinforces
  KUMA's rule never to bundle or sync media without authorization.

### Recommended integration strategy

Keep a small UX checklist only: separate player/public/admin roles; obvious
second-screen lyric and queue state; optional QR entry with request limits;
pre-play key/tempo selection; and privacy-forward settings. Reimplement these
in KUMA from first principles with its own authorization, durable queue,
accessibility, offline behavior, and device testing. Do not link, launch,
inspect, copy from, or distribute SysKaraoke as part of KUMA.

### Classification

**UI-UX reference only.** SysKaraoke is a functional/UI reference only, with
**no code reuse**. It is never a Direct dependency or Authorized code reuse
candidate.

## Karaoke Mugen

### Upstream URL + commit/tag + date

- Canonical application repository: <https://gitlab.com/karaokemugen/code/karaokemugen-app>.
  The official [download page](https://mugen.karaokes.moe/en/download.html)
  identifies it as the source repository; GitHub is a
  [backup mirror](https://github.com/karaokemugen/karaokemugen-app).
- Reference version: stable **v10.0.13 “Ubel Ubuesque” (2026-12-02)** as named
  by the official download page; source branch context is `master` (and `next`
  for development) from that page. Research date: 2026-12-05.
- This is a source/document review only: no upstream code was built, run, or
  copied. Source links below are to the canonical GitLab repository unless a
  URL says “mirror”.

### Relevant features/files

| Upstream public source/document | Relevant capability and KUMA lesson |
| --- | --- |
| [README](https://gitlab.com/karaokemugen/code/karaokemugen-app/-/blob/master/README.md) | The application separates a web app used for search/request/operator work from an engine that plays on the display computer. It supports public/current playlists, reviewable requests, roles, metadata search, local/offline use, and a phone/tablet/desktop interface. |
| [`src/`](https://gitlab.com/karaokemugen/code/karaokemugen-app/-/tree/master/src) | Application/engine source boundary to study only as an architecture reference; KUMA should keep native playback authority outside web UI state. |
| [`kmfrontend/`](https://gitlab.com/karaokemugen/code/karaokemugen-app/-/tree/master/kmfrontend) | Frontend boundary for public and operator UI. The README also documents a public interface, operator controls, and real-time lyrics. |
| [`migrations/`](https://gitlab.com/karaokemugen/code/karaokemugen-app/-/tree/master/migrations) and [`config.sample.yml`](https://gitlab.com/karaokemugen/code/karaokemugen-app/-/blob/master/config.sample.yml) | Persistent configuration/database migration boundary; a useful reminder that KUMA needs explicit durable queue/event schemas, not transient UI state. |
| [`package.json`](https://gitlab.com/karaokemugen/code/karaokemugen-app/-/blob/master/package.json) | Electron/Node build manifest and dependency inventory; the maintained mirror’s [manifest](https://github.com/karaokemugen/karaokemugen-app/blob/next/package.json) declares Electron, TypeScript, a Node >=22.12 runtime, mpv/ffmpeg adapters, conversion packages, PostgreSQL access, WebSocket tooling, and macOS arm64/x64 packaging targets. |
| [Features page](https://mugen.karaokes.moe/en/features.html) | Public product behavior: restricted/closed public mode, smart playlists, blacklist/whitelist, quiz mode, public announcements, QR connection, second synchronized monitor, pre-computed gain, pitch/speed controls, and a WebSocket API. |

The README documents media playback through mpv; subtitle/lyric inputs include
ASS, SRT, Karafun, KAR, UltraStar, and KBP, with non-ASS/SRT formats converted
for mpv. That is a format-coverage reference, not proof that KUMA should inherit
the conversion pipeline or its behavior.

### Reusable libs/modules/algorithms

- **Architecture lessons:** retain a clear local playback authority; expose
  separate public/operator screens; support offline operation; make the
  requestable/current playlist distinction visible; and model restricted versus
  closed public access explicitly.
- **Product/algorithm lessons:** pre-computed loudness/gain metadata can avoid
  abrupt song-to-song level changes; lyric import should be an explicit,
  testable ingestion step rather than being folded into playback.
- **No module is selected for direct adoption in this ticket.** The Mugen app
  includes conversion dependencies (for example `kar-to-ass`, `kbp2ass`, and
  `ultrastar2ass`) in its manifest, but each has its own licence, maintenance,
  input-security, and Unicode/Thai-rendering review requirement. Do not copy
  Mugen wrappers or vendor its dependency graph merely because the app itself
  is MIT.

### License

The canonical upstream [LICENSE.md](https://gitlab.com/karaokemugen/code/karaokemugen-app/-/blob/master/LICENSE.md)
is [MIT](https://gitlab.com/karaokemugen/code/karaokemugen-app/-/raw/master/LICENSE.md):
it permits use, copying, modification, distribution, sublicensing, and sale
subject to retaining the copyright and permission notice. This authorizes reuse
of upstream code in principle, but does **not** license third-party
dependencies, media, karaoke repositories, fonts, or individual content files.
No Mugen source is copied by R02; any future excerpt needs file-level
provenance, the MIT notice, dependency review, KUMA architectural review, and
tests.

### Maintenance status

The official site published stable v10.0.13 on 2026-12-02 and exposes `master`
and `next` downloadable builds. The source repository provides a roadmap link,
contribution documentation, CI/configuration files, a substantial history, and
platform-specific packaging. This is positive maintenance evidence as of the
research date, not a security or support guarantee; KUMA must pin/review any
future selected upstream revision rather than track a floating branch.

### macOS ARM64 + Windows x64 compatibility

- **macOS ARM64:** the official download page offers an Apple Silicon macOS
  image, and the Mugen package manifest’s macOS target lists `arm64` and `x64`.
- **Windows x64:** the official page offers Windows installer/portable builds;
  the manifest uses Windows NSIS/zip targets.
- This proves its distributed Electron product has target artifacts, not that
  KUMA can embed it safely. KUMA remains responsible for independent macOS
  ARM64 and Windows x64 builds/tests of each chosen library.

### Runtime deps

For source installations, Mugen’s README specifies Node.js, PostgreSQL, GNU
patch, mpv, and ffmpeg; it documents mpv >=0.33, ffmpeg >=3, GNU patch >=2.7,
and PostgreSQL >=12 (with 16 recommended). The application runs in Electron,
uses a web frontend, and offers a WebSocket API. Binary releases bundle its
runtime dependencies, but KUMA should not depend on that bundle: Tauri/Rust,
the selected synthesizer/audio stack, and KUMA’s durable sync service are the
intended runtime boundaries.

### Latency/perf notes

Mugen documents pre-computed audio gain and delegates media playback to mpv,
so it is a useful operational reference for normalization and external-player
integration. It publishes no callback deadline, device-buffer, underrun,
transition-frame, or macOS/Windows latency measurements in the reviewed
materials. Electron-to-engine/mpv process boundaries and lyric conversion add
asynchrony that KUMA must not place on its audio callback. Reimplement the
gain-metadata idea offline; measure KUMA's native mixer and MIDI/audio handoffs
with the Phase-0 harness instead of assuming Mugen’s product behavior is
sample-accurate or gapless.

### Integration complexity

**High for direct integration; medium as an architecture/product reference.**
The app combines Electron, a Node service, PostgreSQL, mpv/ffmpeg, format
conversion, an API, data repositories, and a large UI. Embedding it would
duplicate KUMA's desktop/runtime boundaries and complicate packaging, security,
and real-time guarantees. Select small independently licensed libraries only
after their own R-ticket/licence review; otherwise implement narrow KUMA
adapters behind protocol tests.

### Known limitations

- Mugen is not a library or a drop-in audio engine; its Electron/Node/mpv stack
  is architecturally different from KUMA's Tauri/Rust native-mixer plan.
- “Anything mpv supports” transfers media/codec behavior and platform variance
  to mpv; it is not a deterministic KUMA format contract.
- Imported lyric formats are converted for mpv, so conversion correctness,
  rendering, font availability, and Thai/Unicode behavior need KUMA tests.
- The public site notes optional online features and repository/media downloads;
  KUMA must preserve local playback when remote services fail and must not
  upload local media or SoundFonts.
- MIT covers the Mugen application, not third-party packages, downloaded media,
  fonts, metadata repositories, or users' content rights.

### Recommended integration strategy

Use Karaoke Mugen as an **architecture reference**: independently implement
the three-role model (player/public/operator), a reviewable durable request
queue, explicit public access modes, offline-first operation, a separately
tested lyric-import pipeline, and offline loudness analysis. Keep KUMA's Rust
audio engine as the clock and playback authority; do not embed Electron, mpv,
Mugen’s server/database model, or its full dependency tree. A later, narrow
MIT-authorized code-reuse proposal is possible only after a file-level audit,
licence/notice record, dependency review, and project approval.

### Classification

**Architecture reference.** Karaoke Mugen’s MIT licence makes future,
well-attributed code reuse legally possible, but R02 selects no direct
dependency or copied module. Its product boundaries and dependency weight make
full-app integration **not recommended**.
