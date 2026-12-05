import { z } from "zod";
import type { MediaSource } from "./song-request.js";

export const DECK_STATES = [
  "Empty",
  "Loading",
  "Preparing",
  "Ready",
  "Playing",
  "Fading",
  "Completed",
  "Failed",
] as const;

export const deckStateSchema = z.enum(DECK_STATES);
export type DeckState = z.infer<typeof deckStateSchema>;

export const TRANSITION_MODES = [
  "Gapless",
  "SmartNonstop",
  "SmoothMix",
  "DjBeatMix",
  "MidiMedley",
  "LiveBandTransition",
  "AmbientBridge",
] as const;

export const transitionModeSchema = z.enum(TRANSITION_MODES);
export type TransitionMode = z.infer<typeof transitionModeSchema>;

export const sourceCapabilitiesSchema = z.object({
  sampleAccurate: z.boolean(),
  mixable: z.boolean(),
  beatSync: z.boolean(),
  pitchTempo: z.boolean(),
  gaplessGuaranteed: z.boolean(),
});
export type SourceCapabilities = z.infer<typeof sourceCapabilitiesSchema>;

/**
 * Known capability set per media source (docs/ARCHITECTURE_AMENDMENT.md sec. 7).
 *
 * YouTube is externally controlled / network dependent: no sample-accurate
 * scheduling, no mixing, no beat sync, and gapless playback cannot be
 * guaranteed. Local MIDI and local audio are decoded locally and can be
 * scheduled sample-accurately, mixed, beat-synced, and treated as gapless.
 *
 * local_video is a deliberate judgement call feeding a later Phase 0 spike
 * (not a hard requirement of the amendment): video decode and A/V sync make
 * live mixing and beat alignment unreliable, so mixable/beatSync/pitchTempo
 * are false. sampleAccurate stays true because local frames can still be
 * scheduled on the shared clock, but gaplessGuaranteed is false because
 * container/decoder boundaries can introduce observable gaps.
 */
export const SOURCE_CAPABILITIES: Record<MediaSource, SourceCapabilities> = {
  midi: {
    sampleAccurate: true,
    mixable: true,
    beatSync: true,
    pitchTempo: true,
    gaplessGuaranteed: true,
  },
  local_audio: {
    sampleAccurate: true,
    mixable: true,
    beatSync: true,
    pitchTempo: true,
    gaplessGuaranteed: true,
  },
  local_video: {
    sampleAccurate: true,
    mixable: false,
    beatSync: false,
    pitchTempo: false,
    gaplessGuaranteed: false,
  },
  youtube: {
    sampleAccurate: false,
    mixable: false,
    beatSync: false,
    pitchTempo: false,
    gaplessGuaranteed: false,
  },
};

export function getSourceCapabilities(source: MediaSource): SourceCapabilities {
  return SOURCE_CAPABILITIES[source];
}

export const vocalProtectionPolicySchema = z.object({
  waitForFinalLyric: z.boolean(),
  waitForFullSongEnd: z.boolean(),
  skipExcessiveInstrumentalOutro: z.boolean(),
  preserveInstrumentalIntro: z.boolean(),
  shortenExcessiveIntro: z.boolean(),
  allowInstrumentalOverlap: z.boolean(),
  preserveSingerChangeTime: z.boolean(),
  countdownEnabled: z.boolean(),
});
export type VocalProtectionPolicy = z.infer<typeof vocalProtectionPolicySchema>;

export const seamlessSettingsSchema = z.object({
  transitionMode: transitionModeSchema,
  crossfadeDurationSeconds: z.number().min(0).max(10),
  preloadSongCount: z.number().int().nonnegative(),
  introTrimEnabled: z.boolean(),
  outroTrimEnabled: z.boolean(),
  silenceDetectionThresholdDb: z.number(),
  loudnessNormalizationEnabled: z.boolean(),
  vocalProtection: vocalProtectionPolicySchema,
  singerChangeDelaySeconds: z.number().nonnegative(),
  instrumentalBridgeEnabled: z.boolean(),
  automaticQueueReorderingEnabled: z.boolean(),
});
export type SeamlessSettings = z.infer<typeof seamlessSettingsSchema>;

/**
 * Defaults from docs/ARCHITECTURE_AMENDMENT.md sec. 10.
 *
 * The amendment explicitly names: Smart Nonstop, two upcoming songs prepared,
 * four-second maximum crossfade, vocal protection enabled, loudness
 * normalization enabled, automatic bridge enabled, automatic queue reordering
 * disabled.
 *
 * Per-flag vocal-protection judgement calls (the amendment only says "vocal
 * protection enabled", not each sub-flag): keep the final lyric and genuine
 * instrumental intro, preserve singer-change time and enable countdown so a
 * live performance is never rushed; trim excessive silence/outro and allow
 * instrumental overlap so continuous playback works. waitForFullSongEnd is
 * false because requiring the complete song would defeat Smart Nonstop.
 */
export const DEFAULT_SEAMLESS_SETTINGS: SeamlessSettings = {
  transitionMode: "SmartNonstop",
  crossfadeDurationSeconds: 4,
  preloadSongCount: 2,
  introTrimEnabled: true,
  outroTrimEnabled: true,
  silenceDetectionThresholdDb: -45,
  loudnessNormalizationEnabled: true,
  vocalProtection: {
    waitForFinalLyric: true,
    waitForFullSongEnd: false,
    skipExcessiveInstrumentalOutro: true,
    preserveInstrumentalIntro: true,
    shortenExcessiveIntro: true,
    allowInstrumentalOverlap: true,
    preserveSingerChangeTime: true,
    countdownEnabled: true,
  },
  singerChangeDelaySeconds: 8,
  instrumentalBridgeEnabled: true,
  automaticQueueReorderingEnabled: false,
};
