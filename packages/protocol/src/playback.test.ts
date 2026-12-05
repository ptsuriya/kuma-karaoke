import { describe, expect, it } from "vitest";
import { MEDIA_SOURCES } from "./song-request.js";
import {
  DECK_STATES,
  DEFAULT_SEAMLESS_SETTINGS,
  TRANSITION_MODES,
  getSourceCapabilities,
  seamlessSettingsSchema,
  sourceCapabilitiesSchema,
  vocalProtectionPolicySchema,
} from "./playback.js";

const validSettings = {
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

describe("playback enums", () => {
  it("has the 8 deck lifecycle states from section 5", () => {
    expect(DECK_STATES).toEqual([
      "Empty",
      "Loading",
      "Preparing",
      "Ready",
      "Playing",
      "Fading",
      "Completed",
      "Failed",
    ]);
  });

  it("has the 7 transition modes from section 6", () => {
    expect(TRANSITION_MODES).toEqual([
      "Gapless",
      "SmartNonstop",
      "SmoothMix",
      "DjBeatMix",
      "MidiMedley",
      "LiveBandTransition",
      "AmbientBridge",
    ]);
  });
});

// REQUIRED acceptance test from docs/PLAN.md P04: asserts every explicitly
// named section 10 amendment default.
describe("DEFAULT_SEAMLESS_SETTINGS (amendment sec. 10)", () => {
  it("matches every explicitly named default", () => {
    expect(DEFAULT_SEAMLESS_SETTINGS.transitionMode).toBe("SmartNonstop");
    expect(DEFAULT_SEAMLESS_SETTINGS.preloadSongCount).toBe(2);
    expect(DEFAULT_SEAMLESS_SETTINGS.crossfadeDurationSeconds).toBe(4);
    expect(DEFAULT_SEAMLESS_SETTINGS.loudnessNormalizationEnabled).toBe(true);
    expect(DEFAULT_SEAMLESS_SETTINGS.instrumentalBridgeEnabled).toBe(true);
    expect(DEFAULT_SEAMLESS_SETTINGS.automaticQueueReorderingEnabled).toBe(
      false,
    );
  });

  it("enables vocal protection as a whole", () => {
    expect(DEFAULT_SEAMLESS_SETTINGS.vocalProtection).toBeDefined();
    expect(
      Object.values(DEFAULT_SEAMLESS_SETTINGS.vocalProtection).some(Boolean),
    ).toBe(true);
  });

  it("passes its own schema", () => {
    expect(seamlessSettingsSchema.safeParse(DEFAULT_SEAMLESS_SETTINGS).success).toBe(
      true,
    );
  });
});

describe("sourceCapabilitiesSchema", () => {
  it("accepts a valid capability set", () => {
    const result = sourceCapabilitiesSchema.safeParse({
      sampleAccurate: true,
      mixable: true,
      beatSync: true,
      pitchTempo: true,
      gaplessGuaranteed: true,
    });
    expect(result.success).toBe(true);
  });

  it("rejects a missing field", () => {
    const result = sourceCapabilitiesSchema.safeParse({
      sampleAccurate: true,
      mixable: true,
      beatSync: true,
      pitchTempo: true,
    });
    expect(result.success).toBe(false);
  });

  it("rejects wrong types", () => {
    const result = sourceCapabilitiesSchema.safeParse({
      sampleAccurate: "yes",
      mixable: true,
      beatSync: true,
      pitchTempo: true,
      gaplessGuaranteed: true,
    });
    expect(result.success).toBe(false);
  });
});

describe("per-mediaSource capability lookup", () => {
  it("covers all media sources", () => {
    for (const source of MEDIA_SOURCES) {
      expect(sourceCapabilitiesSchema.safeParse(getSourceCapabilities(source)).success).toBe(
        true,
      );
    }
  });

  it("midi and local_audio are sample-accurate and mixable", () => {
    for (const source of ["midi", "local_audio"] as const) {
      const caps = getSourceCapabilities(source);
      expect(caps.sampleAccurate).toBe(true);
      expect(caps.mixable).toBe(true);
    }
  });

  it("local_video is not mixable", () => {
    expect(getSourceCapabilities("local_video").mixable).toBe(false);
  });

  it("youtube cannot guarantee sample-accurate, mixable, beat-synced or gapless playback", () => {
    const caps = getSourceCapabilities("youtube");
    expect(caps.sampleAccurate).toBe(false);
    expect(caps.mixable).toBe(false);
    expect(caps.beatSync).toBe(false);
    expect(caps.gaplessGuaranteed).toBe(false);
  });
});

describe("vocalProtectionPolicySchema", () => {
  it("accepts a valid policy", () => {
    expect(
      vocalProtectionPolicySchema.safeParse(validSettings.vocalProtection).success,
    ).toBe(true);
  });

  it("rejects a missing flag", () => {
    expect(
      vocalProtectionPolicySchema.safeParse({ waitForFinalLyric: true }).success,
    ).toBe(false);
  });

  it("rejects non-boolean flags", () => {
    expect(
      vocalProtectionPolicySchema.safeParse({
        ...validSettings.vocalProtection,
        countdownEnabled: "yes",
      }).success,
    ).toBe(false);
  });
});

describe("seamlessSettingsSchema", () => {
  it("accepts a valid settings object", () => {
    const result = seamlessSettingsSchema.safeParse(validSettings);
    expect(result.success).toBe(true);
  });

  it("rejects an unknown transition mode", () => {
    const result = seamlessSettingsSchema.safeParse({
      ...validSettings,
      transitionMode: "Teleport",
    });
    expect(result.success).toBe(false);
  });

  it("rejects crossfade duration above 10 seconds", () => {
    const result = seamlessSettingsSchema.safeParse({
      ...validSettings,
      crossfadeDurationSeconds: 11,
    });
    expect(result.success).toBe(false);
  });

  it("rejects negative crossfade duration", () => {
    const result = seamlessSettingsSchema.safeParse({
      ...validSettings,
      crossfadeDurationSeconds: -1,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a non-integer preloadSongCount", () => {
    const result = seamlessSettingsSchema.safeParse({
      ...validSettings,
      preloadSongCount: 1.5,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a negative preloadSongCount", () => {
    const result = seamlessSettingsSchema.safeParse({
      ...validSettings,
      preloadSongCount: -1,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a negative singerChangeDelaySeconds", () => {
    const result = seamlessSettingsSchema.safeParse({
      ...validSettings,
      singerChangeDelaySeconds: -1,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a missing vocalProtection block", () => {
    const { vocalProtection: _omit, ...rest } = validSettings;
    const result = seamlessSettingsSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });
});
