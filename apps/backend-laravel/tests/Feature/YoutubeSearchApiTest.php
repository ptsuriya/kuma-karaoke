<?php

namespace Tests\Feature;

use App\Models\Session;
use App\Models\YoutubeVideo;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Tests\TestCase;

class YoutubeSearchApiTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        RateLimiter::clear('yt-search:ip:127.0.0.1');
        RateLimiter::clear('yt-search:session:JOIN23');
    }

    private function makeSession(string $code = 'JOIN23'): Session
    {
        return Session::create([
            'join_code' => $code,
            'queue_version' => 0,
            'status' => 'active',
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function fakeYoutubePayload(string $videoId = 'abc123', string $title = 'Test Song'): array
    {
        return [
            'items' => [
                [
                    'id' => ['kind' => 'youtube#video', 'videoId' => $videoId],
                    'snippet' => [
                        'title' => $title,
                        'channelTitle' => 'Test Channel',
                        'thumbnails' => [
                            'medium' => ['url' => 'https://i.ytimg.com/vi/'.$videoId.'/mqdefault.jpg'],
                        ],
                    ],
                ],
            ],
        ];
    }

    public function test_imported_channel_clips_answer_without_calling_the_api(): void
    {
        $this->makeSession();
        config(['services.youtube.api_key' => 'test-secret-key']);
        Http::fake();
        YoutubeVideo::create([
            'video_id' => 'gmm00000001',
            'title' => 'คาราโอเกะ ไม่รัก...ไม่ต้อง - นิว จิ๋ว',
            'channel_title' => 'GMM Karaoke',
            'channel_id' => 'UCgmm',
            'search_key' => \App\Support\SearchFold::fold('คาราโอเกะ ไม่รัก...ไม่ต้อง - นิว จิ๋ว'),
        ]);

        $res = $this->getJson('/api/sessions/JOIN23/youtube-search?'.http_build_query(['q' => 'ไม่รักไม่ต้อง']));
        $res->assertOk()->assertJsonPath('source', 'directory')->assertJsonPath('items.0.video_id', 'gmm00000001');

        // Nothing imported matches: directory_only never calls the API.
        $none = $this->getJson('/api/sessions/JOIN23/youtube-search?'.http_build_query(['q' => 'zzzz', 'directory_only' => 1]));
        $none->assertOk()->assertJsonCount(0, 'items');
        Http::assertNothingSent();
    }

    public function test_successful_proxied_search_returns_mapped_shape(): void
    {
        $this->makeSession();
        config(['services.youtube.api_key' => 'test-secret-key']);

        Http::fake([
            'https://www.googleapis.com/youtube/v3/search*' => Http::response($this->fakeYoutubePayload('vid1', 'Hello Song'), 200),
        ]);

        $response = $this->getJson('/api/sessions/JOIN23/youtube-search?q=hello');

        $response->assertOk();
        $response->assertExactJson([
            'items' => [
                [
                    'video_id' => 'vid1',
                    'title' => 'Hello Song',
                    'channel_title' => 'Test Channel',
                    'thumbnail_url' => 'https://i.ytimg.com/vi/vid1/mqdefault.jpg',
                ],
            ],
            'cached' => false,
        ]);

        Http::assertSentCount(1);
        Http::assertSent(function ($request) {
            return $request->url() === 'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=10&q=hello'
                && $request->hasHeader('X-goog-api-key', 'test-secret-key');
        });
    }

    public function test_cached_repeat_query_does_not_call_real_api_twice(): void
    {
        $this->makeSession();
        config(['services.youtube.api_key' => 'test-secret-key']);

        Http::fake([
            'https://www.googleapis.com/youtube/v3/search*' => Http::response($this->fakeYoutubePayload('vid1', 'Hello Song'), 200),
        ]);

        $first = $this->getJson('/api/sessions/JOIN23/youtube-search?q=hello');
        $second = $this->getJson('/api/sessions/JOIN23/youtube-search?'.http_build_query(['q' => '  HELLO  ']));

        $first->assertOk()->assertJsonPath('cached', false);
        $second->assertOk()->assertJsonPath('cached', true);
        $second->assertJsonPath('items.0.video_id', 'vid1');

        Http::assertSentCount(1);
    }

    public function test_daily_quota_cutover_at_80_blocks_non_cached_search_without_incrementing(): void
    {
        $this->makeSession();
        config(['services.youtube.api_key' => 'test-secret-key']);
        Carbon::setTestNow('2026-12-05 10:00:00');

        $quotaKey = 'youtube_quota:2026-12-05';
        Cache::put($quotaKey, 80, now()->endOfDay());

        Http::fake([
            'https://www.googleapis.com/youtube/v3/search*' => Http::response($this->fakeYoutubePayload(), 200),
        ]);

        $response = $this->getJson('/api/sessions/JOIN23/youtube-search?q=newsong');

        $response->assertStatus(429);
        $response->assertJsonPath('error', 'quota_exhausted');
        $response->assertJsonPath('message', 'โควต้าค้นหาเต็มสำหรับวันนี้ ลองวางลิงก์ YouTube แทน');
        $this->assertSame(80, Cache::get($quotaKey));

        Http::assertNothingSent();

        Carbon::setTestNow();
    }

    public function test_quota_counter_increments_only_on_real_api_call(): void
    {
        $this->makeSession();
        config(['services.youtube.api_key' => 'test-secret-key']);
        Carbon::setTestNow('2026-12-05 10:00:00');

        Http::fake([
            'https://www.googleapis.com/youtube/v3/search*' => Http::response($this->fakeYoutubePayload('v1', 'One'), 200),
        ]);

        $this->getJson('/api/sessions/JOIN23/youtube-search?q=song one')->assertOk();
        $this->assertSame(1, Cache::get('youtube_quota:2026-12-05'));

        // cached hit should not increment
        $this->getJson('/api/sessions/JOIN23/youtube-search?q=song one')->assertOk()->assertJsonPath('cached', true);
        $this->assertSame(1, Cache::get('youtube_quota:2026-12-05'));

        Http::fake([
            'https://www.googleapis.com/youtube/v3/search*' => Http::response($this->fakeYoutubePayload('v2', 'Two'), 200),
        ]);
        $this->getJson('/api/sessions/JOIN23/youtube-search?q=song two')->assertOk();
        $this->assertSame(2, Cache::get('youtube_quota:2026-12-05'));

        Carbon::setTestNow();
    }

    public function test_per_ip_rate_limit_returns_429(): void
    {
        $this->makeSession();
        config(['services.youtube.api_key' => 'test-secret-key']);

        Http::fake([
            'https://www.googleapis.com/youtube/v3/search*' => Http::response($this->fakeYoutubePayload(), 200),
        ]);

        for ($i = 0; $i < 20; $i++) {
            $this->getJson('/api/sessions/JOIN23/youtube-search?q=song'.$i)->assertOk();
        }

        $response = $this->getJson('/api/sessions/JOIN23/youtube-search?q=song20');
        $response->assertStatus(429);
        $response->assertJsonPath('error', 'rate_limited');
        $this->assertNotNull($response->headers->get('Retry-After'));

        // The 21st was blocked before calling YouTube
        Http::assertSentCount(20);
    }

    public function test_per_session_rate_limit_returns_429(): void
    {
        $this->makeSession();
        config(['services.youtube.api_key' => 'test-secret-key']);

        Http::fake([
            'https://www.googleapis.com/youtube/v3/search*' => Http::response($this->fakeYoutubePayload(), 200),
        ]);

        // Use different IPs to avoid per-IP limit (5/min) while hitting per-session (30/min).
        for ($i = 0; $i < 30; $i++) {
            $ip = '10.0.0.'.($i + 1);
            $this->withServerVariables(['REMOTE_ADDR' => $ip])
                ->getJson('/api/sessions/JOIN23/youtube-search?q=song'.$i)
                ->assertOk();
        }

        $response = $this->withServerVariables(['REMOTE_ADDR' => '10.0.0.200'])
            ->getJson('/api/sessions/JOIN23/youtube-search?q=song99');

        $response->assertStatus(429);
        $response->assertJsonPath('error', 'rate_limited');
        Http::assertSentCount(30);
    }

    public function test_api_key_never_appears_anywhere_in_json_response(): void
    {
        $this->makeSession();
        $secret = 'super-secret-youtube-key-DO-NOT-LEAK';
        config(['services.youtube.api_key' => $secret]);

        Http::fake([
            'https://www.googleapis.com/youtube/v3/search*' => Http::response($this->fakeYoutubePayload('vid1', 'Song'), 200),
        ]);

        $responses = [];
        $responses[] = $this->getJson('/api/sessions/JOIN23/youtube-search?q=hello');
        // cached response
        $responses[] = $this->getJson('/api/sessions/JOIN23/youtube-search?q=hello');
        // invalid query
        $responses[] = $this->getJson('/api/sessions/JOIN23/youtube-search?q=a');
        // unknown session
        $responses[] = $this->getJson('/api/sessions/NOPE99/youtube-search?q=hello');

        foreach ($responses as $response) {
            $body = $response->getContent();
            $this->assertStringNotContainsString($secret, $body);
            $this->assertStringNotContainsString('super-secret-youtube-key', $body);
            $json = $response->json();
            $this->assertIsArray($json);
            $this->assertArrayNotHasKey('api_key', $json);
            $this->assertArrayNotHasKey('key', $json);
        }
    }

    public function test_api_key_not_leaked_on_upstream_error(): void
    {
        $this->makeSession();
        $secret = 'super-secret-youtube-key-DO-NOT-LEAK';
        config(['services.youtube.api_key' => $secret]);

        Http::fake([
            'https://www.googleapis.com/youtube/v3/search*' => Http::response([
                'error' => ['message' => 'Bad key: '.$secret, 'code' => 403],
            ], 403),
        ]);

        $response = $this->getJson('/api/sessions/JOIN23/youtube-search?q=hello');

        $response->assertStatus(429);
        $response->assertJsonPath('error', 'quota_exhausted');
        $this->assertStringNotContainsString($secret, $response->getContent());
        $this->assertStringNotContainsString('Bad key', $response->getContent());
    }

    public function test_invalid_query_returns_422(): void
    {
        $this->makeSession();
        config(['services.youtube.api_key' => 'test-secret-key']);
        Http::fake();

        $this->getJson('/api/sessions/JOIN23/youtube-search?q=a')->assertStatus(422)->assertJsonPath('error', 'invalid_query');
        $this->getJson('/api/sessions/JOIN23/youtube-search?q='.str_repeat('a', 101))->assertStatus(422);
        $this->getJson('/api/sessions/JOIN23/youtube-search')->assertStatus(422);

        Http::assertNothingSent();
    }

    public function test_unknown_session_returns_404(): void
    {
        config(['services.youtube.api_key' => 'test-secret-key']);
        Http::fake();

        $this->getJson('/api/sessions/NOPE99/youtube-search?q=hello')
            ->assertStatus(404)
            ->assertJsonPath('error', 'session_not_found');

        Http::assertNothingSent();
    }
}
