<?php

namespace App\Support;

/**
 * Folds text for song search the same way the desktop app does
 * (apps/desktop/ui/src/components/SongSearch.tsx `normalize`): lower case,
 * no spaces, dots, dashes or underscores, and no Thai tone marks or signs
 * (U+0E47-U+0E4E). So "ไม่รักไม่ต้อง" finds "ไม่รัก...ไม่ต้อง" and
 * "เบอรโทร" finds "เบอร์โทร".
 */
final class SearchFold
{
    public static function fold(string $text): string
    {
        $text = mb_strtolower($text, 'UTF-8');
        $text = str_replace("\u{0E4D}\u{0E32}", "\u{0E33}", $text);
        $text = (string) preg_replace('/[\x{0E47}-\x{0E4E}]/u', '', $text);

        return (string) preg_replace('/[\s._\-]+/u', '', $text);
    }

    /** What a library row is searched by: its title, artist and song number. */
    public static function libraryKey(string $songId, string $title, ?string $artist): string
    {
        $number = basename(str_replace('\\', '/', $songId));

        return self::fold("{$number} {$title} ".($artist ?? ''));
    }
}
