<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\YoutubeVideo;
use App\Support\SearchFold;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;

class YoutubeSearchController extends Controller
{
    private const QUERY_MIN = 2;
    private const QUERY_MAX = 100;
    private const PER_IP_LIMIT = 20;
    private const PER_SESSION_LIMIT = 30;
    private const RATE_WINDOW_SECONDS = 60;
    private const CACHE_TTL_MINUTES = 10;
    private const DAILY_QUOTA_LIMIT = 80;

    public function search(Request $request, string $joinCode): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);
        if ($session === null) {
            return response()->json([
                'error' => 'session_not_found',
                'message' => 'No active session with that join code.',
            ], 404);
        }

        $rawQuery = $request->query('q');
        if (! is_string($rawQuery)) {
            return $this->invalidQueryResponse();
        }

        $query = trim($rawQuery);
        $length = mb_strlen($query);
        if ($length < self::QUERY_MIN || $length > self::QUERY_MAX) {
            return $this->invalidQueryResponse();
        }

        // Imported karaoke channels first: free, no quota and no rate limit.
        // `live=1` skips them (a guest asked to search all of YouTube);
        // `directory_only=1` never calls the API (search-as-you-type).
        if (! $request->boolean('live')) {
            $local = $this->directoryItems($query);
            if ($local !== [] || $request->boolean('directory_only')) {
                return response()->json(['items' => $local, 'source' => 'directory']);
            }
        }

        $ip = (string) ($request->ip() ?? 'unknown');
        $ipKey = 'yt-search:ip:'.$ip;
        $sessionKey = 'yt-search:session:'.$joinCode;

        if (RateLimiter::tooManyAttempts($ipKey, self::PER_IP_LIMIT)) {
            return $this->rateLimitedResponse($ipKey);
        }
        if (RateLimiter::tooManyAttempts($sessionKey, self::PER_SESSION_LIMIT)) {
            return $this->rateLimitedResponse($sessionKey);
        }

        RateLimiter::hit($ipKey, self::RATE_WINDOW_SECONDS);
        RateLimiter::hit($sessionKey, self::RATE_WINDOW_SECONDS);

        $cacheKey = 'yt-search:q:'.mb_strtolower($query);
        $cached = Cache::get($cacheKey);
        if (is_array($cached)) {
            return response()->json([
                'items' => $cached,
                'cached' => true,
            ]);
        }

        $quotaKey = 'youtube_quota:'.Carbon::now()->toDateString();
        $used = (int) Cache::get($quotaKey, 0);
        if ($used >= self::DAILY_QUOTA_LIMIT) {
            return response()->json([
                'error' => 'quota_exhausted',
                'message' => 'โควต้าค้นหาเต็มสำหรับวันนี้ ลองวางลิงก์ YouTube แทน',
            ], 429);
        }

        $apiKey = config('services.youtube.api_key');
        if (! is_string($apiKey) || $apiKey === '') {
            return response()->json([
                'error' => 'youtube_unavailable',
                'message' => 'การค้นหา YouTube ไม่พร้อมใช้งานตอนนี้ ลองวางลิงก์ YouTube แทน',
            ], 503);
        }

        $response = Http::acceptJson()
            ->timeout(8)
            ->withHeaders(['X-goog-api-key' => $apiKey])
            ->get('https://www.googleapis.com/youtube/v3/search', [
                'part' => 'snippet',
                'type' => 'video',
                'videoEmbeddable' => 'true',
                'maxResults' => 10,
                'q' => $query,
            ]);

        $this->incrementQuota($quotaKey);

        if (! $response->successful()) {
            return $this->upstreamErrorResponse($response->status());
        }

        $items = $this->mapItems($response->json('items'));
        Cache::put($cacheKey, $items, now()->addMinutes(self::CACHE_TTL_MINUTES));

        return response()->json([
            'items' => $items,
            'cached' => false,
        ]);
    }

    /**
     * @return array<int, array{video_id: string, title: string, channel_title: string, thumbnail_url: string}>
     */
    private function directoryItems(string $query): array
    {
        $folded = SearchFold::fold($query);
        if ($folded === '') {
            return [];
        }
        $escaped = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $folded);

        return YoutubeVideo::query()
            ->whereRaw("search_key LIKE ? ESCAPE '\\'", ["%{$escaped}%"])
            ->orderByDesc('published_at')
            ->limit(10)
            ->get(['video_id', 'title', 'channel_title'])
            ->map(fn (YoutubeVideo $video) => [
                'video_id' => $video->video_id,
                'title' => $video->title,
                'channel_title' => $video->channel_title,
                'thumbnail_url' => "https://i.ytimg.com/vi/{$video->video_id}/mqdefault.jpg",
            ])
            ->all();
    }

    /**
     * @return array<int, array{video_id: string, title: string, channel_title: string, thumbnail_url: string|null}>
     */
    private function mapItems(mixed $items): array
    {
        if (! is_array($items)) {
            return [];
        }

        $mapped = [];
        foreach ($items as $item) {
            if (! is_array($item)) {
                continue;
            }
            $videoId = data_get($item, 'id.videoId');
            $title = data_get($item, 'snippet.title');
            $channelTitle = data_get($item, 'snippet.channelTitle');
            $thumbnail = data_get($item, 'snippet.thumbnails.medium.url');
            if (! is_string($videoId) || $videoId === '') {
                continue;
            }
            $mapped[] = [
                'video_id' => $videoId,
                'title' => is_string($title) ? $title : '',
                'channel_title' => is_string($channelTitle) ? $channelTitle : '',
                'thumbnail_url' => is_string($thumbnail) ? $thumbnail : null,
            ];
        }

        return $mapped;
    }

    private function incrementQuota(string $quotaKey): void
    {
        if (! Cache::has($quotaKey)) {
            Cache::put($quotaKey, 1, now()->endOfDay());
            return;
        }

        Cache::increment($quotaKey);
    }

    private function invalidQueryResponse(): JsonResponse
    {
        return response()->json([
            'error' => 'invalid_query',
            'message' => 'คำค้นหาต้องยาว 2-100 ตัวอักษร',
        ], 422);
    }

    private function rateLimitedResponse(string $key): JsonResponse
    {
        $retryAfter = RateLimiter::availableIn($key);

        return response()->json([
            'error' => 'rate_limited',
            'message' => 'ค้นหาบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่',
        ], 429)->header('Retry-After', (string) max(1, $retryAfter));
    }

    private function upstreamErrorResponse(int $status): JsonResponse
    {
        if ($status === 403 || $status === 429) {
            return response()->json([
                'error' => 'quota_exhausted',
                'message' => 'โควต้าค้นหาเต็มสำหรับวันนี้ ลองวางลิงก์ YouTube แทน',
            ], 429);
        }

        return response()->json([
            'error' => 'youtube_unavailable',
            'message' => 'ค้นหา YouTube ไม่ได้ตอนนี้ ลองวางลิงก์ YouTube แทน',
        ], 502);
    }
}
