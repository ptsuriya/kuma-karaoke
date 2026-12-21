<?php

namespace Tests\Feature;

use App\Models\LibraryItem;
use App\Models\Session;
use App\Models\SongRequest;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

class HostSyncApiTest extends TestCase
{
    use RefreshDatabase;

    private string $hostToken;

    private function makeSession(string $code = 'SYNC23'): Session
    {
        $this->hostToken = Str::random(48);

        return Session::create([
            'join_code' => $code,
            'queue_version' => 0,
            'status' => 'active',
            'host_token_hash' => hash('sha256', $this->hostToken),
        ]);
    }

    /**
     * @return array<string, string>
     */
    private function hostAuth(): array
    {
        return ['Authorization' => "Bearer {$this->hostToken}"];
    }

    public function test_snapshot_put_get_round_trip(): void
    {
        $session = $this->makeSession();

        $payload = [
            'queue_version' => 3,
            'now_playing' => [
                'request_id' => (string) Str::uuid(),
                'title' => 'เพลงทดสอบ',
                'artist' => 'ศิลปิน',
                'media_source' => 'midi',
                'song_key' => 'Am',
                'singer_name' => 'Somchai',
                'pitch_adj' => -2,
            ],
            'queue' => [
                [
                    'title' => 'YouTube Song',
                    'artist' => 'YT Artist',
                    'media_source' => 'youtube',
                    'video_id' => 'dQw4w9WgXcQ',
                    'singer_name' => 'Malee',
                    'pitch_adj' => 0,
                ],
            ],
        ];

        $put = $this->putJson(
            "/api/sessions/{$session->join_code}/snapshot",
            $payload,
            $this->hostAuth(),
        );
        $put->assertOk();
        $put->assertJsonPath('queue_version', 3);
        $put->assertJsonPath('now_playing.title', 'เพลงทดสอบ');
        $put->assertJsonPath('now_playing.media_source', 'midi');
        $put->assertJsonPath('now_playing.video_id', null);
        $put->assertJsonPath('queue.0.video_id', 'dQw4w9WgXcQ');
        $put->assertJsonPath('queue.0.song_key', null);
        $this->assertNotNull($put->json('snapshot_at'));

        $get = $this->getJson("/api/sessions/{$session->join_code}/snapshot");
        $get->assertOk();
        $get->assertJsonPath('queue_version', 3);
        $get->assertJsonPath('now_playing.title', 'เพลงทดสอบ');
        $get->assertJsonPath('queue.0.title', 'YouTube Song');
        $get->assertJsonPath('queue.0.singer_name', 'Malee');

        // Public snapshot must not expose filesystem/path-like fields.
        $json = $get->json();
        $this->assertArrayNotHasKey('path', $json['now_playing']);
        $this->assertArrayNotHasKey('folder', $json['now_playing']);
        $this->assertArrayNotHasKey('file_path', $json['now_playing']);
    }

    public function test_snapshot_requires_host_token(): void
    {
        $session = $this->makeSession();

        $this->putJson("/api/sessions/{$session->join_code}/snapshot", [
            'queue_version' => 0,
            'now_playing' => null,
            'queue' => [],
        ])->assertStatus(401);
    }

    public function test_requests_status_filter_requires_host_token(): void
    {
        $session = $this->makeSession();

        SongRequest::create([
            'session_id' => $session->id,
            'singer_name' => 'A',
            'song_id' => 'song-1',
            'media_source' => 'midi',
            'pitch_adj' => 0,
            'tempo_adj' => 1.0,
            'status' => 'Pending',
            'idempotency_key' => 'k1',
            'requested_at' => now(),
        ]);
        SongRequest::create([
            'session_id' => $session->id,
            'singer_name' => 'B',
            'song_id' => 'song-2',
            'media_source' => 'midi',
            'pitch_adj' => 0,
            'tempo_adj' => 1.0,
            'status' => 'Accepted',
            'idempotency_key' => 'k2',
            'requested_at' => now()->addSecond(),
        ]);

        $this->getJson("/api/sessions/{$session->join_code}/requests?status=Pending")
            ->assertStatus(401);

        $res = $this->getJson(
            "/api/sessions/{$session->join_code}/requests?status=Pending",
            $this->hostAuth(),
        );
        $res->assertOk();
        $res->assertJsonCount(1);
        $res->assertJsonPath('0.status', 'Pending');
        $res->assertJsonPath('0.singer_name', 'A');
    }

    public function test_chunked_library_upload_deletes_stale_rows_after_final_chunk(): void
    {
        $session = $this->makeSession();

        LibraryItem::create([
            'song_id' => 'OLD/stale-song',
            'title' => 'Stale',
            'artist' => 'Old',
            'media_source' => 'midi',
            'last_upload_id' => (string) Str::uuid(),
        ]);
        LibraryItem::create([
            'song_id' => 'KEEP/shared-song',
            'title' => 'Keep Old Name',
            'artist' => 'Old Artist',
            'media_source' => 'midi',
            'last_upload_id' => (string) Str::uuid(),
        ]);

        $uploadId = (string) Str::uuid();

        $chunk0 = $this->putJson(
            "/api/sessions/{$session->join_code}/library",
            [
                'upload_id' => $uploadId,
                'chunk' => 0,
                'total' => 2,
                'items' => [
                    ['song_id' => '/mnt/songs/KEEP/shared-song', 'title' => 'Keep New Name', 'artist' => 'New Artist'],
                ],
            ],
            $this->hostAuth(),
        );
        $chunk0->assertOk()->assertJsonPath('final', false);

        // Stale row still exists before final chunk.
        $this->assertDatabaseHas('library_items', ['song_id' => 'OLD/stale-song']);

        $chunk1 = $this->putJson(
            "/api/sessions/{$session->join_code}/library",
            [
                'upload_id' => $uploadId,
                'chunk' => 1,
                'total' => 2,
                'items' => [
                    ['song_id' => 'NEW/fresh-song', 'title' => 'สดใส', 'artist' => 'เบิร์ด ธงไชย'],
                ],
            ],
            $this->hostAuth(),
        );
        $chunk1->assertOk()->assertJsonPath('final', true);

        $this->assertDatabaseMissing('library_items', ['song_id' => 'OLD/stale-song']);
        $this->assertDatabaseHas('library_items', ['song_id' => 'KEEP/shared-song', 'title' => 'Keep New Name']);
        $this->assertDatabaseHas('library_items', ['song_id' => 'NEW/fresh-song', 'title' => 'สดใส']);
        $this->assertSame(2, LibraryItem::query()->count());
    }

    public function test_library_search_supports_thai_text_and_hides_paths(): void
    {
        $session = $this->makeSession();
        $uploadId = (string) Str::uuid();

        $this->putJson(
            "/api/sessions/{$session->join_code}/library",
            [
                'upload_id' => $uploadId,
                'chunk' => 0,
                'total' => 1,
                'items' => [
                    ['song_id' => 'C:/Users/Host/Karaoke/THAI001/เพลงรัก', 'title' => 'เพลงรัก', 'artist' => 'เบิร์ด ธงไชย'],
                    ['song_id' => 'D:\\Songs\\ENG001\\Hello', 'title' => 'Hello', 'artist' => 'Adele'],
                ],
            ],
            $this->hostAuth(),
        )->assertOk();

        // A real client always percent-encodes non-ASCII query values; raw
        // UTF-8 bytes embedded directly in a URL string break PHP's own
        // query-string parsing before this ever reaches the controller.
        $res = $this->getJson("/api/sessions/{$session->join_code}/library?" . http_build_query(['q' => 'เบิร์ด', 'limit' => 30]));
        $res->assertOk();
        $res->assertJsonCount(1, 'items');
        $res->assertJsonPath('items.0.title', 'เพลงรัก');
        $res->assertJsonPath('items.0.artist', 'เบิร์ด ธงไชย');
        $res->assertJsonPath('items.0.song_id', 'THAI001/เพลงรัก');

        // No filesystem path or folder leakage beyond opaque folder/id.
        $this->assertStringNotContainsString('C:/Users', $res->getContent());
        $this->assertStringNotContainsString('Karaoke', $res->getContent());
        $this->assertStringNotContainsString('D:\\', $res->getContent());

        $thaiTitle = $this->getJson('/api/sessions/'.$session->join_code.'/library?q='.urlencode('เพลงรัก'));
        $thaiTitle->assertOk();
        $thaiTitle->assertJsonCount(1, 'items');
        $thaiTitle->assertJsonPath('items.0.song_id', 'THAI001/เพลงรัก');
    }

    public function test_library_search_ignores_spaces_dots_and_tone_marks(): void
    {
        $session = $this->makeSession();

        $this->putJson(
            "/api/sessions/{$session->join_code}/library",
            [
                'upload_id' => (string) Str::uuid(),
                'chunk' => 0,
                'total' => 1,
                'items' => [
                    ['song_id' => 'NCN/43922', 'title' => 'ไม่รัก...ไม่ต้อง', 'artist' => 'นิว_จิ๋ว'],
                    ['song_id' => 'NCN/10001', 'title' => 'ขอใจเธอแลกเบอร์โทร', 'artist' => 'หญิงลี'],
                ],
            ],
            $this->hostAuth(),
        )->assertOk();

        foreach (['ไม่รักไม่ต้อง', 'ไม่รัก ไม่ต้อง', 'ขอใจเธอแลกเบอรโทร', 'นิวจิ๋ว', '43922'] as $q) {
            $res = $this->getJson("/api/sessions/{$session->join_code}/library?".http_build_query(['q' => $q]));
            $res->assertOk();
            $this->assertCount(1, $res->json('items'), "query: {$q}");
        }
    }

    public function test_guest_song_request_rate_limit_triggers_429_on_21st_request(): void
    {
        $session = $this->makeSession();

        for ($i = 1; $i <= 20; $i++) {
            $response = $this->postJson("/api/sessions/{$session->join_code}/requests", [
                'singer_name' => 'Guest',
                'song_id' => 'song-'.$i,
                'media_source' => 'midi',
                'pitch_adj' => 0,
                'tempo_adj' => 1.0,
                'idempotency_key' => 'rate-'.$i,
            ]);
            $response->assertCreated();
        }

        $twentyFirst = $this->postJson("/api/sessions/{$session->join_code}/requests", [
            'singer_name' => 'Guest',
            'song_id' => 'song-21',
            'media_source' => 'midi',
            'pitch_adj' => 0,
            'tempo_adj' => 1.0,
            'idempotency_key' => 'rate-21',
        ]);

        $twentyFirst->assertStatus(429);
    }
}
