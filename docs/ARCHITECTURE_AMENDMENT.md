# Architecture Amendment — Remote Song Ordering and Seamless Playback

Mandatory requirements for KUMA Karaoke Studio. These override any conflicting
earlier decisions.

## 1. Hybrid Local and Remote Architecture

KUMA Karaoke Studio remains a standalone desktop application, independent of
Watch Together. It reuses existing server infrastructure (where suitable) to
host remote song ordering, session management, and synchronization. Users
must not be required to be on the same Wi-Fi network as the desktop host.

**Remote Server** is responsible for:
- Karaoke session management
- QR-based room joining
- Guest identities
- Song requests and order intake
- Queue synchronization
- Song library metadata synchronization
- Remote administration
- Judge authentication
- Judge score submission
- Audience voting
- Competition results
- Realtime event delivery

Reuse existing server infrastructure where suitable, but create an
independent application, API namespace, and database or isolated database
schema. Do not modify or disrupt the existing Watch Together production
application. Inspect the current server architecture before selecting the
backend technology, and reuse existing infrastructure where appropriate
instead of introducing unnecessary services.

**Desktop Host** is responsible for:
- All real-time audio processing
- MIDI playback
- Local audio and video playback
- YouTube playback adapter
- SoundFont management
- VST/AU hosting
- DSP
- Microphone processing
- Automatic scoring
- Dual Deck playback
- AutoMix
- Lyrics rendering
- Local song library
- Local database
- Playback state
- Audio device management
- Offline fallback

Never route real-time audio through the remote server. The desktop host must
initiate outbound connections to the remote server. No port forwarding or
public exposure of the desktop machine is required.

## 2. Exactly Three Primary Interfaces

1. TV Display — runs locally on the desktop host.
2. Admin Panel — supports direct LAN connection for latency-sensitive mixer
   controls, and remote connection through the server for queue/session
   administration.
3. User Panel — hosted remotely, accessed through a QR code. Users must be
   able to request songs over mobile data or any available internet
   connection. Provide a local fallback URL and QR code when the remote
   server is unavailable.

## 3. Remote Song Ordering Protocol

Each song request must contain: unique request ID, session ID, guest ID,
singer name, song ID, media source, preferred pitch adjustment, preferred
tempo adjustment, requested timestamp, request status, idempotency key.

Supported states: Pending, Accepted, Queued, Preparing, Ready, Playing,
Completed, Cancelled, Failed.

The remote server is authoritative for submitted requests and their
delivery status. The desktop host is authoritative for actual playback and
active queue execution. Reconciliation rules between remote orders and the
local playback queue must be explicit.

Provide: WebSocket synchronization, command acknowledgements, automatic
reconnection, persistent event delivery, duplicate prevention, queue
versioning, idempotent request processing, stale command rejection, pending
request recovery, conflict resolution.

If internet access is lost, continue playing and managing the locally
available queue. When the connection returns, reconcile pending requests
without duplicating or unexpectedly interrupting songs.

Synchronize song metadata only by default. Do not upload local MIDI, audio,
video, or microphone recordings to the remote server without explicit
authorization.

## 4. Seamless Playback Is a Core Requirement

Seamless playback must be implemented during the core karaoke MVP — not
postponed to an advanced DJ phase. The application must support continuous
playback across compatible media sources without unnecessary loading
silence, via a dedicated Playback Orchestrator and Transition Controller.

## 5. Dual Deck Architecture

- Deck A: active playback
- Deck B: prepared upcoming playback
- Shared master mixer for compatible audio sources
- Independent deck gain, source adapters, transport state, pitch/tempo
- Shared sample-accurate clock where technically possible
- Configurable preloading, smooth gain transitions

Deck lifecycle: Empty, Loading, Preparing, Ready, Playing, Fading,
Completed, Failed.

Preload the next compatible song while the current plays. Prepare: media
decoding, audio buffers, MIDI parsing, SoundFont allocation, lyrics,
reference melody, pitch/tempo settings, loudness analysis, cue points,
transition metadata.

Never load large SoundFonts or perform expensive initialization inside the
real-time audio callback. Use bounded memory and configurable preload
limits.

## 6. Transition Modes

- **Gapless** — start the next compatible track immediately after the
  current ends.
- **Smart Nonstop** — detect and skip unnecessary leading/trailing silence
  without removing intentional musical rests or vocal sections.
- **Smooth Mix** — configurable crossfade between suitable outro/intro
  sections.
- **DJ BeatMix** — beat alignment, tempo sync, phrase alignment, harmonic
  compatibility, EQ transitions.
- **MIDI Medley** — rhythmically compatible MIDI songs transition
  continuously: tempo map alignment, bar/phrase alignment, drum continuity,
  bass/chord transition, instrument state management, sustain handling,
  MIDI note cleanup, lyrics sync. Prevent stuck notes and unintended program
  changes.
- **Live Band Transition** — configurable MIDI transition patterns, fills,
  or instrumental bridges; styles: Pop, Rock, Acoustic, Sam Cha, Luk Thung,
  Mor Lam, Jazz, EDM. Prefer deterministic musical rules and user-owned
  transition assets before generative AI.
- **Ambient Bridge** — when the upcoming song is not ready, optionally play
  a short local instrumental bridge rather than leaving silence; fade out
  smoothly when the next song becomes ready. Provide a maximum waiting
  duration and configurable fallback policy.

## 7. Cross-Source Transition Matrix

Support and test transitions between: MIDI↔MIDI, MIDI↔local audio,
MIDI↔local video, local audio↔local audio, local video↔local video,
YouTube↔MIDI, YouTube↔YouTube.

Do not assume all source adapters support sample-accurate scheduling, audio
mixing, or beat synchronization — expose source-specific capabilities. For
YouTube, respect official playback requirements and platform policies: do
not bypass advertisements, access restrictions, or required player
behavior; do not claim guaranteed gapless playback for externally
controlled or network-dependent media. Provide graceful transitions and
accurate status indicators when seamless playback cannot be guaranteed.

## 8. Karaoke-Specific Transition Protection

Never cut off: active vocal phrases, required lyrics, final sustained
notes, unfinished performances, competition performances.

Use reference melody, lyric timing, MIDI events, and optional microphone
voice activity to assist transition selection. Configurable transition
policies: wait until the final lyric finishes, wait until the complete song
finishes, skip excessive instrumental outro, preserve instrumental intro,
shorten excessive intro, allow instrumental overlap, preserve singer change
time, enable/disable countdown.

When the next singer is different, optionally display their name before
the next vocal entry. In Contest Mode, finalize the scoring window before
starting the next performance. Exclude transition audio and bridge music
from the automatic scoring timeline.

## 9. Audio Continuity and Gain Management

Equal-power crossfades, smooth parameter changes, loudness normalization,
per-deck gain, master gain, peak protection, master limiter, click-free
start/stop, audio buffer underrun detection, output device recovery. Avoid
abrupt volume changes between MIDI, local audio, local video, and
externally controlled media. Use loudness measurements where available
rather than peak normalization alone. Maintain sufficient headroom when
both decks play simultaneously. Never block the real-time audio thread.

## 10. Admin Transition Settings

Add a Seamless Playback section to the Admin Panel with: enable/disable
continuous playback, transition mode, crossfade duration, preload song
count, intro/outro trimming, silence detection threshold, loudness
normalization, protect active vocals, singer change delay, countdown,
instrumental bridge, emergency transition fallback, manual transition
trigger, preview next song, Deck A/B readiness indicators.

**Default settings** (configurable initial defaults, not permanent
limits):
- Smart Nonstop enabled
- Two upcoming songs prepared where resources permit
- Four-second maximum crossfade
- Vocal protection enabled
- Loudness normalization enabled
- Automatic bridge enabled
- Automatic queue reordering disabled

## 11. Offline Resilience

Remote server failure must not interrupt local playback. Retain: local song
library, accepted song requests, active playback queue, audio presets,
judge scores already synchronized, competition configuration, playback
history. Provide direct LAN administration and local song ordering as
fallback mechanisms. Synchronize pending events safely when the server
becomes available again.

## 12. Updated Implementation Priorities

- **Phase 0:** Inspect existing server infrastructure. Evaluate independent
  deployment options. Validate remote WebSocket synchronization. Validate
  local audio playback. Prototype Dual Deck playback. Measure transition
  latency. Validate MIDI-to-MIDI and MIDI-to-audio transitions.
- **Phase 1:** Desktop application foundation. Remote song ordering server.
  Three primary interfaces. QR joining. Persistent queue. Remote and LAN
  synchronization.
- **Phase 2:** MIDI and local media playback. Thai lyrics. SoundFonts. Dual
  Deck. Gapless playback. Smart Nonstop. Basic crossfade. Preloading. Local
  fallback.
- **Phase 3:** Professional mixer. EQ and DSP. Microphone effects. Loudness
  normalization.
- **Phase 4:** Judge scoring. Automatic scoring. Hybrid scoring.
  Competition management.
- **Phase 5:** Advanced AutoMix. BeatMix. MIDI Medley. Live Band
  transitions.
- **Phase 6:** AI audio processing. VST/AU instruments. Smart arrangement.
  Production hardening.

## 13. Acceptance Tests

Verify, using actual playback: at least 100 consecutive local track
transitions; MIDI-to-MIDI; MIDI-to-audio; audio-to-MIDI; changing singer
between tracks; preserving the final vocal phrase; switching pitch and
tempo between tracks; score finalization before the next contestant; remote
request duplication prevention; remote server disconnection during
playback; automatic reconnection and queue reconciliation; local
administration while offline; audio device disconnection and recovery;
upcoming track preparation failure; unsupported YouTube transition
fallback.

Measure transition gaps, audio underruns, peak levels, memory growth, CPU
usage, and latency. For supported local media, target zero unintended
audio-buffer gaps in gapless mode. Do not claim seamless playback until
measured and verified on actual target hardware (macOS ARM64, Windows x64).
