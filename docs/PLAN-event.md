# KUMA Karaoke Studio: plan for the rest of the work up to the 2026-12-25 event

Written by an Opus planning pass on 2026-12-05. Spec bodies referenced below
live under `docs/specs/`. Research outputs land under `docs/research/` and
`docs/phase0/` as tickets complete.

## 1. Facts found that change the plan

Read against the code and an 8,000-song read-only sample from
`KUMA_NCN_ROOT`.

**Most NCN parse failures come from three bugs, not "different
sub-formats":**

1. **Odd-length `.cur` files.** Most failing cursor files end in one lone
   `0xFF` byte. `read_cursor_values` uses `chunks_exact(2)` in
   `crates/kuma-midi/src/ncn.rs`, which silently drops that byte. Most of
   the "delta=1" bucket is this.
   - Fix: read a trailing odd byte as `0xFFFF` (hold to end).
   - In the 8k sample this recovered 742 of 7,378 readable songs (+10%).
2. **Untimed trailer lines.** The last `.lyr` line is usually a credit with
   no `\r` and no cursor values. Examples: `Music_By_นิค_คาราโอเกะ`,
   `Nick_Karaoke Professional`, an email address, or `"     \x1a"` (DOS
   EOF).
   - When the remaining shortfall fits inside the last line: +2,797 songs
     (+38%). Within the last 2 lines: +309. Within 3 lines: +72. More than
     3 lines: 65 songs.
   - This is most of the "delta 2-39" bucket.
3. **About 5,900 songs are not even listed.** Companion files with
   different letter case (`066006175.MID` next to mixed-case
   `.LYR`/`.CUR`) total 5,923 against 71,390 exact matches. `scan_folder`
   and `play_song` build lowercase `{id}.lyr`/`{id}.cur` paths and skip the
   song when the read fails. The DriveG volume is case-sensitive, so these
   never load.

Projected result: about 95-98% of roughly 77.3k songs parse, against 45%
of 71.4k today. That is a projection from the sample; the real-data
survey after the fixes is the actual measurement. Whatever is left (more
than 3 tail lines, the roughly 1,381 "other" failures) goes to one
investigation ticket (T-N3), with no promise it can be fixed. All of this
reads the project's own non-encrypted format; guardrail 5 is not touched.
EMK is no longer off limits: see docs/adr/0007-emk-support.md.

**Other code facts:**

- **Nothing connects the desktop queue to any backend.** The queue lives
  in `localStorage` in `App.tsx`. `crates/kuma-lan` and `crates/kuma-queue`
  are empty folders, not workspace members. Laravel has no Reverb and
  never hears about playback. Choosing a hub (Q1) blocks every guest,
  admin or QR feature.
- **Laravel today:**
  - `UpdateRequestStatusRequest` requires an `actor` body field.
    `RequestStateMachine` only lets `remote` or `admin` accept or queue a
    request, and only `host` can mark it Preparing or later. A host token
    must therefore map to the roles `{host, admin}`.
  - `library_items` already exists (`song_id` is unique and global).
  - Tests run offline (sqlite `:memory:`), so workers can check Laravel
    work themselves.
- **`kuma-audio` cannot be dropped into cpal as it is:**
  - `Source` has no `Send` bound, so a `Mixer` cannot move into the cpal
    callback.
  - Swapping a deck's source while the stream runs needs a lock-free ring.
    `rtrb` is not in `Cargo.lock` (new crate).
  - `Deck::take_source` already exists for dropping a source away from the
    audio callback.
  - `SoundFontSynth` does not expose end-of-song (`end_of_sequence` is
    private).
- **Pitch:** `transpose()` changes the SMF before
  `SoundFontSynth::with_sound_font` reserializes it. In about 0.8% of
  songs it falls back to the original bytes, which silently drops the key
  change. rustysynth cannot seek, so changing the key of the song that is
  playing means restarting it.
- **YouTube search quota:** `search.list` costs 100 units out of a default
  10,000/day, so about 100 searches a day. Unified search must never run
  a YouTube search on every keystroke. The host's key must never reach
  guest phones.
- **Desktop to Laravel over HTTP:** a fetch from a `tauri://` page to
  `http://mhee-dev...` risks CORS and mixed-content blocking. Use
  `tauri-plugin-http` (new crate + npm package) with a URL allow-list.
- **Packaged build risks:** a YouTube embed loaded from the
  `tauri://localhost` origin may fail with a player-configuration
  (referrer) error, not only 101/150. Fallback: `tauri-plugin-localhost`
  (new crate). `localStorage` starts empty under the packaged origin, so
  the API key, paths and queue from dev mode do not carry over.
- **Insecure-context limit:** guest phones on `http://` LAN pages have no
  `crypto.randomUUID`. Idempotency keys must use a `crypto.getRandomValues`
  fallback.
- **Collision hotspots:** `App.tsx`, `player.rs` and `lib.rs`
  (`invoke_handler`) are each touched by 4-6 tickets. Split them into
  modules first (T-SPLIT), then run lanes one at a time per file.

## 2. Architecture defaults (hold unless section 5's answers change them)

**Hub (recommended answer to Q1): Laravel on mhee-dev, HTTP polling, no
Reverb for this event.**
- The desktop stays the queue and playback authority (ADR-0002). With the
  host token it: pushes a queue/now-playing snapshot; pulls Pending
  requests and accepts them; pushes playback statuses.
- Guests use a static SPA (`apps/user-panel`) that Laravel serves itself
  under `/guest/` (same origin, no CORS). Polls the snapshot every 3s.
- If mhee-dev is unreachable, the desktop keeps playing its local queue
  and shows an "offline" badge.

**Cover art:**
- YouTube items: `https://i.ytimg.com/vi/<id>/mqdefault.jpg`.
- MIDI items: a generated SVG on the client — background gradient hued by
  an FNV-1a hash of `folder/id`; the title's first grapheme cluster, large
  (`Intl.Segmenter('th')` so Thai vowel/tone marks stay attached); a small
  "MIDI" badge and the key. No image files, no uploads (guardrail 3).

**Pitch:**
- Each queue item carries its own key, -6..+6 (validated server-side
  against the protocol range -12..12).
- Changing the key of the song that is playing restarts it from the
  beginning, after a confirm dialog. The key name shown updates.
- `pitch_applied: false` shown honestly when the 0.8% fallback drops the
  key change.
- Control hidden for YouTube; Laravel rejects non-zero `pitch_adj` for
  YouTube requests.

**Transitions:**
- Modes: Off, Gapless, SmartNonstop. Default SmartNonstop, 4s equal-power
  crossfade (amendment §10).
- MIDI<->MIDI runs inside the audio engine; Gapless is armed in the audio
  core itself (sample-accurate).
- Anything involving YouTube is a volume ramp via `setVolume`, labelled
  "best effort, continuity not guaranteed".
- A crossfade never starts before the final timed lyric line ends
  (guardrail 9 / §8). YouTube volume only changes during the content's
  final crossfade seconds — no mute otherwise, no seek, no ad
  detection/skipping.

**Guest YouTube (recommended answer to Q4):** guests search the local
catalog through Laravel and can paste a YouTube link. YouTube keyword
search stays host-only, search-on-Enter, 10-minute cache.

**Outside-LAN guests (recommended answer to Q3):** same guest SPA through
the Cloudflare Tunnel the user opens/closes. Supabase relay + Vercel page
+ static catalog are a stretch goal (Wave 4), only if green by Dec 20.

**Admin Panel:** desktop window is the admin for rehearsal. A phone Admin
Panel (P2) is `#/admin` in the same guest SPA, unlocked by a second QR
code the host screen shows, token in the URL fragment (never reaches
server logs).

**TV display:** the same single window, fullscreen "TV mode" adds a QR
code + join-code overlay + next-3-songs strip. A separate OS window is
cut.

## 3. Tickets (dispatch-workers format)

Labels: **[RUST]** orchestrator re-verifies on the networked host.
**[TS]** worker self-checks (once T0-DEPS installs packages). **[PHP]**
worker self-checks (sqlite in-memory). **[USER]** needs the user's own
hands.

### Wave 0 (Dec 5-6): orchestrator and user

**T0-DEPS. Tier 0, orchestrator, [RUST][TS]**
Install all new deps before any dispatch (workers have no network):
- Crates: `rtrb` into `crates/kuma-audio`; `tauri-plugin-http` into
  `apps/desktop/src-tauri`, registered in `lib.rs`. Allow-list it in
  `capabilities/default.json` to `http://mhee-dev.rbru.ac.th/*`,
  `https://*.trycloudflare.com/*` (or the named tunnel host), and
  `http://localhost:8000/*`.
- npm (desktop UI): `qrcode.react`, `@tauri-apps/plugin-http`.
- Scaffold `apps/user-panel` as Vite + React + TypeScript + vitest
  (`pnpm --filter user-panel add ...`), `build` script `--outDir
  ../backend-laravel/public/guest --base /guest/`.
- Check: `cargo test --workspace && npm --prefix apps/desktop/ui run build
  && pnpm --filter user-panel build`. Commit lockfiles.

**T-PKG-YT. Tier 1, orchestrator builds, user watches [USER]. Day 1,
highest risk.**
- Spec: `docs/specs/packaged-youtube.md`.
- `npm --prefix apps/desktop/ui run tauri build` on the event OS (Q2),
  launch the packaged app, enter the API key, play one MIDI song and
  three YouTube videos (music video / ad-bearing / embed-blocked).
- Record results in `docs/phase0/packaged-youtube.md`.
- If the player shows a config/referrer error or stays blank: dispatch
  T-PKG-FIX (`tauri-plugin-localhost`, orchestrator installs; set
  `origin` in `playerVars`).
- Windows event machine -> user builds on Windows.

**T-SPLIT. Tier 1, [RUST][TS], one worker.**
- Spec: `docs/specs/split.md`. Mechanical module split, no behaviour
  change, to remove collision hotspots in `player.rs` and `App.tsx`.
- Acceptance: `cargo test -p kuma-desktop && npm --prefix
  apps/desktop/ui run build`. No renamed IPC commands, Thai strings
  byte-identical.

### Wave 1 (Dec 6-9): parallel lanes, non-overlapping files

- **T-N1** case-insensitive companion files [RUST] — spec
  `ncn-fixes.md` §1.
- **T-N2** cursor odd byte + untimed trailer lines [RUST] — spec
  `ncn-fixes.md` §2-3.
- **T-U1** unified search [TS] — spec `unified-search.md`.
- **T-L1** host token, stop trusting `actor` body field [PHP], Tier 3
  high risk — spec `lan-hub.md` §A. Adversarial tests required. Reviewed
  by a different model, then an Opus pass.
- **T-G1** guest SPA queue view + cover art [TS] — spec `lan-hub.md` §C.

### Wave 2 (Dec 8-13)

- **T-K1** pitch through IPC [RUST], after T-N2 — spec `pitch.md`.
- **T-E1** engine core in kuma-audio [RUST], Tier 3, after T-K1 — spec
  `engine-transitions.md` §1. `assert_no_alloc` + armed-gapless-start +
  garbage-collected-retired-source tests required. Opus reviews
  real-time safety.
- **T-L2** host sync endpoints [PHP], after T-L1 — spec `lan-hub.md` §B.
- **T-L3** Laravel serves the guest SPA [PHP].
- **T-G3** Laravel YouTube search proxy for guests [PHP], after T-L1 —
  spec `youtube-proxy.md` (user decision 2026-12-05, overrides the
  planner's host-only default).
- **T-G2** guest request flow [TS], after T-G1, T-L2 and T-G3 — spec
  `lan-hub.md` §C2 + `youtube-proxy.md`'s frontend section.
- **T-E2** engine wired into the player [RUST], Tier 3, after T-E1 and
  T-K1 — spec `engine-transitions.md` §2.
- **T-K2** pitch in the UI [TS], after T-K1 — spec `pitch.md` §UI.
- **T-H1** desktop sync client [TS], after T-L2 — spec `lan-hub.md` §D.
- **T-H2** QR code + TV mode [TS], after T-H1 — spec `lan-hub.md` §E.

### Wave 3 (Dec 12-16)

- **T-E3** transition UI + YouTube handoffs [TS], after T-E2 — spec
  `engine-transitions.md` §3.
- **T-N3** survey of residual parse failures — orchestrator + a
  `--mode read` worker; spec `ncn-fixes.md` §4. Output
  `docs/research/ncn-residual-failures.md`. T-N4 (fix) only dispatched if
  one bucket >= 500 songs with a clear byte-level cause.
- **T-A1/T-A2/T-A3** Admin Panel (P2), after T-L1 / T-A1 — spec
  `lan-hub.md` §F.
- **T-RB** event runbook (docs) -> `docs/RUNBOOK-event.md`.

### Wave 4 (Dec 21-23, stretch — only if Q3 says yes and green by Dec 20)

- **T-S2** static catalog export [TS].
- **T-S3** relay page [TS] — Vercel + Supabase publishable key only.
- **T-S4** relay pull in Laravel [PHP] — `php artisan relay:pull --loop`,
  service_role key read from mhee-dev's own `.env` only.

### Steps only the user can do [USER]

- Answer section 5's 4 questions.
- Watch the packaged build play YouTube (T-PKG-YT); Windows build on the
  Windows machine if Q2 says Windows.
- SSH/deploy to mhee-dev, put `.env` values there.
- Open and close the Cloudflare Tunnel every time (guardrail 0).
- Scan the QR code with a real phone on the venue Wi-Fi.
- Rehearsal on real hardware/speakers/TV.
- Stretch only: `supabase login`, new project, `supabase link`, `db push`
  (guardrail 2, needs explicit approval each time); `vercel login` +
  deploy; put the `service_role` key into mhee-dev's `.env`.

### Wave 5 (added 2026-12-06, user-requested: MIDI mixer/EQ + YouTube vocal
cut/EQ + unified search, Opus-designed UI)

- **T-DSP1** MIDI 5-band EQ (real-time, `kuma-audio`) + pre-play per-channel
  mute (`kuma-midi`) [Rust]. No dependency on T-DSP2.
- **T-DSP2** YouTube embed audio spike: classic L-R vocal-cut + 5-band EQ via
  Tauri `initialization_script_for_all_frames`, ported from
  `watch_together/extension/content.js` under the scoped exception in
  `docs/adr/0006-youtube-audio-processing-exception.md` [Rust+TS]. No
  dependency on T-DSP1. If this spike fails, YouTube stays volume/fade-only
  and only the MIDI mixer (T-DSP1) ships.
- **T-DSP3** unified search box (merge local-catalog + YouTube search into
  one input; local filters every keystroke, YouTube search only on
  Enter/long-debounce, reusing `ytCache`/the existing quota budget) + mixer
  panel UI, Opus-designed layout handed to a worker to implement (no
  implementation on Opus, matching the existing Opus-use rule below); depends
  on T-DSP1 for the MIDI controls it wires up, degrades gracefully if T-DSP2
  isn't ready (YouTube EQ/vocal controls hidden, MIDI ones shown).
- **T-DSP4** (stretch, only if T-DSP2 passes its manual check by ~Dec 11) AI
  vocal separation: port `watch_together`'s vocal-remover pipeline's
  *algorithm*, not its asset — load `vocal-remover-v4.onnx` from a
  user-chosen external file path at runtime (SoundFont pattern), never
  committed (guardrail 8). First confirm WebGPU + onnxruntime-web actually
  run inside this app's WKWebView; if not, classic L-R stays the only
  YouTube vocal-cut engine and this is deferred past the event.

### Opus use

Planning (this doc) + three reviews: T-E1/T-E2 real-time safety, T-L1
auth, and the final pre-rehearsal check. A cheap model (codex/muse)
reviews other medium-risk tickets. No implementation on Opus.

## 4. Schedule

| Date | Work | Gate |
|---|---|---|
| Dec 5-6 | Questions answered, T0-DEPS, T-PKG-YT, T-SPLIT | YouTube known to work, or T-PKG-FIX dispatched |
| Dec 6-9 | T-N1, T-N2, T-U1, T-L1, T-G1 in parallel (3 workers) | parse survey >= 90% |
| Dec 8-13 | T-K1 -> T-E1 -> T-E2 (Rust, serial); T-L2 -> T-L3 -> T-G2 (PHP/TS); T-K2, T-H1 -> T-H2 | guest phone sees queue on LAN (dev) |
| Dec 12-16 | T-E3, T-N3 (+T-N4 if justified), T-RB; P2: T-A1-3 | |
| Dec 16-17 | Feature freeze; Opus reviews; second packaged build on event machine | |
| Dec 18-20 | Rehearsal, real mhee-dev deploy + phones [USER] | fixes only after this |
| Dec 21-24 | Bug fixes; Wave 4 stretch only if green | |

Critical path for the rehearsal: T-PKG-YT, the N tickets, the K tickets,
T-U1, T-L1-3, T-G1-2, T-H1-2, T-E1-3. Admin is P2, relay is P3.

## 5. Questions for the user — answered 2026-12-05

1. **Venue network**: assumed yes (same LAN reaches mhee-dev directly).
   Laravel-hub architecture (§2) stands. Add a reachability check to
   `T-RB` runbook, run before the event: from a phone on the actual event
   WiFi, confirm `mhee-dev.rbru.ac.th` is reachable. If it is not, the
   Laravel-hub design needs a fallback (embedded LAN server in
   `kuma-lan`) — a new planning pass, not built now.
2. **Event machine**: undecided (could be this Mac or the Windows PC).
   Run `T-PKG-YT`'s checklist on this Mac now; also prepare the same
   checklist for the user to re-run on Windows once/if that machine is
   chosen. Both must pass before the event, not just one.
3. **Outside-LAN guests**: same Cloudflare Tunnel + same guest SPA as
   LAN guests, no separate system. Supabase relay / Vercel page (Wave 4)
   is **not built** unless asked again later — dropped from the active
   plan, kept only as a documented stretch option.
4. **Guest YouTube search**: guests MAY search YouTube themselves (not
   local-catalog-only as the planner recommended). New ticket **T-G3**
   (`docs/specs/youtube-proxy.md`) added to Wave 2: a Laravel-side proxy
   holding the API key server-side, with per-IP/per-session rate limits
   and a hard daily-quota cutover at 80 of the shared ~100/day budget, so
   guest searches cannot exhaust the host's own search ability.

## Critical files for implementation

- `crates/kuma-midi/src/ncn.rs`
- `apps/desktop/src-tauri/src/player.rs`
- `crates/kuma-audio/src/mixer.rs` (+ `source.rs`)
- `apps/desktop/ui/src/App.tsx`
- `apps/backend-laravel/app/Support/RequestStateMachine.php` (+
  `app/Http/Requests/UpdateRequestStatusRequest.php`, `routes/api.php`)
