<?php

namespace App\Support;

/**
 * Settings an admin tablet may change on the desktop, and the values the
 * desktop reports back in its snapshot. Anything not listed is dropped.
 * Keep in step with apps/desktop/ui/src/sync/settings.ts.
 */
final class HostSettings
{
    public const THEMES = ['kuma', 'christmas', 'newyear', 'ocean', 'sakura', 'neon', 'logo', 'custom'];

    /** A valid {key, value} pair for a `setting` command, or null. */
    public static function command(mixed $payload): ?array
    {
        if (! is_array($payload) || ! is_string($payload['key'] ?? null) || ! array_key_exists('value', $payload)) {
            return null;
        }
        $key = $payload['key'];
        $value = self::value($key, $payload['value']);

        return $value === self::INVALID ? null : ['key' => $key, 'value' => $value];
    }

    private const INVALID = "\0invalid";

    private static function value(string $key, mixed $value): mixed
    {
        $int = fn (int $min, int $max) => is_int($value) && $value >= $min && $value <= $max ? $value : self::INVALID;

        return match ($key) {
            'volume', 'vocal_cut' => $int(0, 100),
            'pitch' => $int(-6, 6),
            'reverb', 'chorus' => $int(0, 200),
            'tempo' => (is_int($value) || is_float($value)) && $value >= 0.7 && $value <= 1.3 ? round((float) $value, 2) : self::INVALID,
            'guide', 'paused', 'hold' => is_bool($value) ? $value : self::INVALID,
            'drum_kit' => $value === null ? null : $int(0, 127),
            'eq_preset' => is_string($value) && mb_strlen($value) <= 40 && $value !== '' ? $value : self::INVALID,
            'theme' => is_string($value) && in_array($value, self::THEMES, true) ? $value : self::INVALID,
            'banner' => is_string($value) && mb_strlen($value) <= 80 ? $value : self::INVALID,
            default => self::INVALID,
        };
    }

    /** The desktop's current settings for the snapshot, cleaned and size-limited. */
    public static function snapshot(mixed $settings): ?array
    {
        if (! is_array($settings)) {
            return null;
        }
        $out = [];
        foreach (['volume', 'vocal_cut', 'pitch', 'reverb', 'chorus', 'tempo', 'guide', 'paused', 'hold', 'drum_kit', 'eq_preset', 'theme', 'banner'] as $key) {
            if (array_key_exists($key, $settings)) {
                $value = self::value($key, $settings[$key]);
                if ($value !== self::INVALID) {
                    $out[$key] = $value;
                }
            }
        }
        // The stage's colours, so the guest page can match the TV.
        $colours = [];
        foreach (['stage', 'on_stage', 'primary', 'accent', 'bg', 'ink'] as $name) {
            $hex = $settings['theme_colors'][$name] ?? null;
            if (is_string($hex) && preg_match('/^#[0-9a-fA-F]{6}$/', $hex)) {
                $colours[$name] = strtolower($hex);
            }
        }
        if ($colours !== []) {
            $out['theme_colors'] = $colours;
        }
        $source = $settings['source'] ?? null;
        $out['source'] = in_array($source, ['midi', 'youtube'], true) ? $source : null;
        $out['eq_presets'] = self::strings($settings['eq_presets'] ?? [], 20, 40);
        $out['drum_kits'] = [];
        foreach (array_slice(is_array($settings['drum_kits'] ?? null) ? $settings['drum_kits'] : [], 0, 128) as $kit) {
            if (is_array($kit) && is_int($kit['program'] ?? null) && $kit['program'] >= 0 && $kit['program'] < 128 && is_string($kit['name'] ?? null)) {
                $out['drum_kits'][] = ['program' => $kit['program'], 'name' => mb_substr($kit['name'], 0, 40)];
            }
        }

        return $out;
    }

    /** @return list<string> */
    private static function strings(mixed $values, int $count, int $length): array
    {
        if (! is_array($values)) {
            return [];
        }

        return array_values(array_map(
            fn ($value) => mb_substr($value, 0, $length),
            array_slice(array_filter($values, 'is_string'), 0, $count)
        ));
    }
}
