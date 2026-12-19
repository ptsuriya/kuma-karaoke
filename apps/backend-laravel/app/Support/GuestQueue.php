<?php

namespace App\Support;

use App\Models\Session;
use App\Models\SongRequest;

/** What counts against a guest's request limit (G5). */
final class GuestQueue
{
    /** Statuses of a request the host has not started playing. */
    public const WAITING = ['Pending', 'Accepted', 'Queued'];

    /** Request ids in the host's last pushed queue (not the song playing now). */
    public static function queuedIds(Session $session): ?array
    {
        $snapshot = $session->snapshot;
        if (! is_array($snapshot) || ! is_array($snapshot['queue'] ?? null)) {
            return null;
        }

        $ids = [];
        foreach ($snapshot['queue'] as $item) {
            if (is_array($item) && isset($item['request_id']) && is_string($item['request_id'])) {
                $ids[$item['request_id']] = true;
            }
        }

        return $ids;
    }

    public static function nowPlayingId(Session $session): ?string
    {
        $snapshot = $session->snapshot;
        $id = is_array($snapshot) ? ($snapshot['now_playing']['request_id'] ?? null) : null;

        return is_string($id) && $id !== '' ? $id : null;
    }

    /**
     * Songs this guest is still waiting for: requests the host has not picked
     * up yet, plus accepted ones still in the host's queue. A song the host
     * removed or already played stops counting even if its status lagged.
     */
    public static function waitingCount(Session $session, string $guestId): int
    {
        $requests = SongRequest::query()
            ->where('session_id', $session->getKey())
            ->where('guest_id', $guestId)
            ->whereIn('status', self::WAITING)
            ->get(['id', 'status']);

        $queued = self::queuedIds($session);

        return $requests->filter(function (SongRequest $request) use ($queued): bool {
            if ($request->status === 'Pending' || $queued === null) {
                return true;
            }

            return isset($queued[$request->getKey()]);
        })->count();
    }
}
