<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\LibraryItem;
use App\Support\SearchFold;
use App\Models\Session;
use App\Support\HostSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class HostSyncController extends Controller
{
    /**
     * @return array<string, mixed>
     */
    private function snapshotRules(): array
    {
        $item = [
            'request_id' => ['nullable', 'uuid'],
            'title' => ['required', 'string', 'min:1', 'max:255'],
            'artist' => ['nullable', 'string', 'max:255'],
            'media_source' => ['required', 'string', Rule::in(['midi', 'youtube'])],
            'video_id' => ['nullable', 'string', 'max:32'],
            'song_key' => ['nullable', 'string', 'max:64'],
            'singer_name' => ['nullable', 'string', 'max:255'],
            'pitch_adj' => ['required', 'integer'],
        ];

        return [
            'queue_version' => ['required', 'integer', 'min:0'],
            'now_playing' => ['nullable', 'array'],
            'queue' => ['present', 'array', 'max:200'],
            'queue.*' => ['array'],
            'settings' => ['nullable', 'array'],
        ] + $this->prefixRules('now_playing', $item) + $this->prefixRules('queue.*', $item);
    }

    /**
     * @param array<string, mixed> $rules
     * @return array<string, mixed>
     */
    private function prefixRules(string $prefix, array $rules): array
    {
        $out = [];
        foreach ($rules as $key => $rule) {
            $out[$prefix.'.'.$key] = $rule;
        }
        return $out;
    }

    public function putSnapshot(Request $request, string $joinCode): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);
        if ($session === null) {
            return $this->sessionNotFound();
        }

        $rules = $this->snapshotRules();
        // Nothing playing: the desktop sends now_playing: null, which is fine.
        if ($request->input('now_playing') === null) {
            $rules = array_filter($rules, fn ($key) => ! str_starts_with($key, 'now_playing.'), ARRAY_FILTER_USE_KEY);
        }
        $data = $request->validate($rules);
        $this->validateSnapshotItems($request, $data);

        $snapshot = [
            'queue_version' => (int) $data['queue_version'],
            'now_playing' => $this->normalizeItem($data['now_playing'] ?? null),
            'queue' => array_map(fn ($item) => $this->normalizeItem($item), $data['queue']),
            'settings' => HostSettings::snapshot($request->input('settings')),
        ];

        $session->snapshot = $snapshot;
        $session->snapshot_at = now();
        $session->save();

        return response()->json($this->snapshotResponse($session));
    }

    public function showSnapshot(string $joinCode): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);
        if ($session === null) {
            return $this->sessionNotFound();
        }

        return response()->json($this->withAvatars($session, $this->snapshotResponse($session)));
    }

    /** Photo avatars sent in the public snapshot: now playing plus the next few. */
    private const SNAPSHOT_PHOTO_AVATARS = 5;

    /**
     * Adds each item's singer avatar (the guest's extra.avatar) to the public
     * snapshot, looked up by request_id, so the desktop need not send it.
     * Every phone polls this, so photos (up to ~45 KB each) go only with the
     * song playing and the next few; later items keep preset/mystery avatars.
     *
     * @param array<string, mixed> $response
     * @return array<string, mixed>
     */
    private function withAvatars(Session $session, array $response): array
    {
        $ids = [];
        $items = array_merge([$response['now_playing']], $response['queue']);
        foreach ($items as $item) {
            if (is_array($item) && is_string($item['request_id'] ?? null) && \Illuminate\Support\Str::isUuid($item['request_id'])) {
                $ids[] = $item['request_id'];
            }
        }
        if ($ids === []) {
            return $response;
        }

        $avatars = [];
        $session->songRequests()->whereIn('id', array_unique($ids))->get(['id', 'extra'])
            ->each(function ($request) use (&$avatars): void {
                $avatar = is_array($request->extra) ? ($request->extra['avatar'] ?? null) : null;
                if (is_array($avatar)) {
                    $avatars[(string) $request->id] = $avatar;
                }
            });

        $attach = function (?array $item, bool $photoAllowed) use ($avatars): ?array {
            $avatar = is_array($item) ? ($avatars[$item['request_id'] ?? ''] ?? null) : null;
            if ($avatar === null || (($avatar['kind'] ?? null) === 'photo' && ! $photoAllowed)) {
                return $item;
            }
            $item['avatar'] = $avatar;

            return $item;
        };

        $response['now_playing'] = $attach($response['now_playing'], true);
        foreach ($response['queue'] as $i => $item) {
            $response['queue'][$i] = $attach($item, $i < self::SNAPSHOT_PHOTO_AVATARS);
        }

        return $response;
    }

    public function listRequests(Request $request, string $joinCode): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);
        if ($session === null) {
            return $this->sessionNotFound();
        }

        $data = $request->validate([
            'status' => ['nullable', 'string', 'max:64'],
        ]);

        $query = $session->songRequests()->orderBy('requested_at')->orderBy('id');
        if (isset($data['status']) && $data['status'] !== '') {
            $query->where('status', $data['status']);
        }

        return response()->json($query->get());
    }

    public function putLibrary(Request $request, string $joinCode): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);
        if ($session === null) {
            return $this->sessionNotFound();
        }

        $data = $request->validate([
            'upload_id' => ['required', 'uuid'],
            'chunk' => ['required', 'integer', 'min:0'],
            'total' => ['required', 'integer', 'min:1'],
            'items' => ['present', 'array', 'max:5000'],
            'items.*.song_id' => ['required', 'string', 'min:1', 'max:255'],
            'items.*.title' => ['required', 'string', 'min:1', 'max:255'],
            'items.*.artist' => ['nullable', 'string', 'max:255'],
        ]);

        $chunk = (int) $data['chunk'];
        $total = (int) $data['total'];
        if ($chunk >= $total) {
            return response()->json([
                'error' => 'invalid_chunk',
                'message' => 'chunk must be less than total.',
            ], 422);
        }

        $now = now();
        $rows = [];
        foreach ($data['items'] as $item) {
            $songId = $this->normalizeSongId((string) $item['song_id']);
            $rows[] = [
                'id' => (string) \Illuminate\Support\Str::uuid(),
                'song_id' => $songId,
                'title' => (string) $item['title'],
                'artist' => isset($item['artist']) ? (string) $item['artist'] : null,
                'media_source' => $this->mediaSourceForSongId($songId),
                'search_key' => SearchFold::libraryKey(
                    $songId,
                    (string) $item['title'],
                    isset($item['artist']) ? (string) $item['artist'] : null,
                ),
                'metadata' => null,
                'last_upload_id' => $data['upload_id'],
            ];
        }

        DB::transaction(function () use ($rows, $data, $chunk, $total): void {
            foreach (array_chunk($rows, 500) as $batch) {
                LibraryItem::upsert(
                    $batch,
                    ['song_id'],
                    ['title', 'artist', 'media_source', 'search_key', 'last_upload_id']
                );
            }

            if ($chunk === $total - 1) {
                LibraryItem::query()
                    ->where(function ($q) use ($data) {
                        $q->whereNull('last_upload_id')
                          ->orWhere('last_upload_id', '!=', $data['upload_id']);
                    })
                    ->delete();
            }
        });

        return response()->json([
            'ok' => true,
            'upload_id' => $data['upload_id'],
            'chunk' => $chunk,
            'total' => $total,
            'received' => count($rows),
            'final' => $chunk === $total - 1,
        ]);
    }

    public function searchLibrary(Request $request, string $joinCode): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);
        if ($session === null) {
            return $this->sessionNotFound();
        }

        $data = $request->validate([
            'q' => ['nullable', 'string', 'max:255'],
            'limit' => ['nullable', 'integer', 'min:1', 'max:100'],
        ]);

        $q = trim((string) ($data['q'] ?? ''));
        $limit = (int) ($data['limit'] ?? 30);

        $query = LibraryItem::query()
            ->select(['song_id', 'title', 'artist', 'media_source'])
            ->orderBy('title');

        if ($q !== '') {
            $escaped = $this->escapeLike($q);
            $folded = SearchFold::fold($q);
            $foldedEscaped = $this->escapeLike($folded);
            $query->where(function ($builder) use ($escaped, $folded, $foldedEscaped) {
                $builder->where('title', 'like', "%{$escaped}%")
                    ->orWhere('artist', 'like', "%{$escaped}%");
                // Spaces, dots and tone marks ignored, as on the desktop.
                if ($folded !== '') {
                    $builder->orWhere('search_key', 'like', "%{$foldedEscaped}%");
                }
            });
        }

        $items = $query->limit($limit)->get()->map(fn (LibraryItem $item) => [
            'song_id' => $this->publicSongId((string) $item->song_id),
            'title' => $item->title,
            'artist' => $item->artist,
            'media_source' => $item->media_source,
        ])->values();

        return response()->json(['items' => $items]);
    }

    /**
     * @param array<string, mixed> $data
     */
    private function validateSnapshotItems(Request $request, array $data): void
    {
        $items = [];
        if (array_key_exists('now_playing', $data) && is_array($data['now_playing'])) {
            $items[] = ['path' => 'now_playing', 'item' => $data['now_playing']];
        }
        foreach (($data['queue'] ?? []) as $i => $item) {
            if (is_array($item)) {
                $items[] = ['path' => "queue.$i", 'item' => $item];
            }
        }
        foreach ($items as $entry) {
            $item = $entry['item'];
            $path = $entry['path'];
            $media = $item['media_source'] ?? null;
            $videoId = $item['video_id'] ?? null;
            if ($media === 'youtube') {
                if (! is_string($videoId) || ! preg_match('/^[\w-]{11}$/', $videoId)) {
                    abort(response()->json([
                        'message' => 'Validation failed.',
                        'errors' => [$path.'.video_id' => ['video_id must be a YouTube video id (11 chars) for youtube items.']],
                    ], 422));
                }
            }
        }
    }

    /**
     * @param mixed $item
     * @return array<string, mixed>|null
     */
    private function normalizeItem(mixed $item): ?array
    {
        if (! is_array($item)) {
            return null;
        }

        $out = [
            'request_id' => isset($item['request_id']) ? (string) $item['request_id'] : null,
            'title' => (string) $item['title'],
            'artist' => isset($item['artist']) && $item['artist'] !== '' ? (string) $item['artist'] : null,
            'media_source' => (string) $item['media_source'],
            'video_id' => isset($item['video_id']) && $item['video_id'] !== '' ? (string) $item['video_id'] : null,
            'song_key' => isset($item['song_key']) && $item['song_key'] !== '' ? (string) $item['song_key'] : null,
            'singer_name' => isset($item['singer_name']) && $item['singer_name'] !== '' ? (string) $item['singer_name'] : null,
            'pitch_adj' => (int) ($item['pitch_adj'] ?? 0),
        ];

        if ($out['media_source'] === 'youtube') {
            $out['song_key'] = null;
        }
        if ($out['media_source'] === 'midi') {
            $out['video_id'] = null;
        }

        return $out;
    }

    private function normalizeSongId(string $songId): string
    {
        $normalized = str_replace('\\', '/', trim($songId));
        $parts = array_values(array_filter(explode('/', $normalized), fn ($p) => $p !== '' && $p !== '.'));
        if (count($parts) >= 2) {
            return $parts[count($parts) - 2].'/'.$parts[count($parts) - 1];
        }
        return $parts[count($parts) - 1] ?? $normalized;
    }

    private function publicSongId(string $songId): string
    {
        return $this->normalizeSongId($songId);
    }

    private function mediaSourceForSongId(string $songId): string
    {
        return str_starts_with($songId, 'youtube/') ? 'youtube' : 'midi';
    }

    private function escapeLike(string $value): string
    {
        return str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $value);
    }

    /**
     * @return array<string, mixed>
     */
    private function snapshotResponse(Session $session): array
    {
        $snapshot = is_array($session->snapshot) ? $session->snapshot : [
            'queue_version' => (int) $session->queue_version,
            'now_playing' => null,
            'queue' => [],
        ];

        return [
            'queue_version' => (int) ($snapshot['queue_version'] ?? $session->queue_version),
            'now_playing' => $this->normalizeItem($snapshot['now_playing'] ?? null),
            'queue' => array_values(array_map(
                fn ($item) => $this->normalizeItem(is_array($item) ? $item : null),
                is_array($snapshot['queue'] ?? null) ? $snapshot['queue'] : []
            )),
            'settings' => HostSettings::snapshot($snapshot['settings'] ?? null),
            'snapshot_at' => $session->snapshot_at?->toISOString(),
        ];
    }

    private function sessionNotFound(): JsonResponse
    {
        return response()->json([
            'error' => 'session_not_found',
            'message' => 'No active session with that join code.',
        ], 404);
    }
}
