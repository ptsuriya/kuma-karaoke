<?php

namespace Tests\Feature;

use App\Models\Session;
use App\Models\SongRequest;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

/** Singer avatars in extra.avatar: validation, host sync and the public snapshot. */
class AvatarApiTest extends TestCase
{
    use RefreshDatabase;

    private string $hostToken;

    private function makeSession(): Session
    {
        $this->hostToken = Str::random(48);

        return Session::create([
            'join_code' => 'AVA234',
            'queue_version' => 0,
            'status' => 'active',
            'host_token_hash' => hash('sha256', $this->hostToken),
        ]);
    }

    /**
     * @param array<string, mixed>|null $avatar
     * @return array<string, mixed>
     */
    private function payload(?array $avatar, string $key = 'key-1', string $guestId = ''): array
    {
        $body = [
            'singer_name' => 'Somchai',
            'song_id' => 'song-123',
            'media_source' => 'midi',
            'pitch_adj' => 0,
            'idempotency_key' => $key,
            'extra' => ['title' => 'เพลงทดสอบ', 'avatar' => $avatar],
        ];
        if ($guestId !== '') {
            $body['guest_id'] = $guestId;
        }

        return $body;
    }

    private function photo(int $length): string
    {
        $prefix = 'data:image/jpeg;base64,';

        return $prefix.str_repeat('A', $length - strlen($prefix));
    }

    public function test_preset_avatar_is_accepted_and_reaches_host_sync_unchanged(): void
    {
        $session = $this->makeSession();
        $this->postJson('/api/sessions/AVA234/requests', $this->payload(['kind' => 'preset', 'id' => 'bear']))
            ->assertCreated();

        $list = $this->getJson('/api/sessions/AVA234/requests', ['Authorization' => "Bearer {$this->hostToken}"]);
        $list->assertOk();
        $list->assertJsonPath('0.extra.avatar', ['kind' => 'preset', 'id' => 'bear']);
        $list->assertJsonPath('0.extra.title', 'เพลงทดสอบ');
    }

    public function test_character_avatar_is_accepted_and_reaches_host_sync(): void
    {
        $this->makeSession();
        $look = ['skin' => 'f6c9a0', 'hair' => 'long', 'hairColor' => '2b1a14', 'glasses' => 'round'];
        $this->postJson('/api/sessions/AVA234/requests', $this->payload(['kind' => 'character', 'look' => $look]))
            ->assertCreated();

        $this->getJson('/api/sessions/AVA234/requests', ['Authorization' => "Bearer {$this->hostToken}"])
            ->assertJsonPath('0.extra.avatar', ['kind' => 'character', 'look' => $look]);
    }

    public function test_character_with_markup_in_a_part_is_rejected(): void
    {
        $this->makeSession();
        $this->postJson('/api/sessions/AVA234/requests', $this->payload(['kind' => 'character', 'look' => ['hair' => '"/><script>']]))
            ->assertUnprocessable();
    }

    public function test_mystery_avatar_is_accepted(): void
    {
        $this->makeSession();
        $body = $this->payload(['kind' => 'mystery']);
        $body['singer_name'] = '????';
        $this->postJson('/api/sessions/AVA234/requests', $body)->assertCreated();

        $this->assertSame(['kind' => 'mystery'], SongRequest::query()->firstOrFail()->extra['avatar']);
    }

    public function test_photo_avatar_at_the_limit_is_accepted(): void
    {
        $this->makeSession();
        $this->postJson('/api/sessions/AVA234/requests', $this->payload(['kind' => 'photo', 'data' => $this->photo(60000)]))
            ->assertCreated();
    }

    public function test_oversized_photo_is_rejected(): void
    {
        $this->makeSession();
        $this->postJson('/api/sessions/AVA234/requests', $this->payload(['kind' => 'photo', 'data' => $this->photo(60001)]))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['extra.avatar.data']);
    }

    public function test_photo_that_is_not_an_image_data_url_is_rejected(): void
    {
        $this->makeSession();
        $this->postJson('/api/sessions/AVA234/requests', $this->payload(['kind' => 'photo', 'data' => 'https://example.com/a.jpg']))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['extra.avatar.data']);
    }

    public function test_bad_kind_is_rejected(): void
    {
        $this->makeSession();
        $this->postJson('/api/sessions/AVA234/requests', $this->payload(['kind' => 'url', 'id' => 'bear']))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['extra.avatar.kind']);
    }

    public function test_bad_preset_id_is_rejected(): void
    {
        $this->makeSession();
        $this->postJson('/api/sessions/AVA234/requests', $this->payload(['kind' => 'preset', 'id' => 'Bear<1>']))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['extra.avatar.id']);
        $this->postJson('/api/sessions/AVA234/requests', $this->payload(['kind' => 'preset']))
            ->assertStatus(422)
            ->assertJsonValidationErrors(['extra.avatar.id']);
    }

    public function test_request_without_avatar_still_works(): void
    {
        $this->makeSession();
        $this->postJson('/api/sessions/AVA234/requests', $this->payload(null))->assertCreated();
    }

    public function test_public_snapshot_carries_avatars_by_request_id(): void
    {
        $session = $this->makeSession();
        $ids = [];
        $avatars = [
            ['kind' => 'photo', 'data' => $this->photo(200)],
            ['kind' => 'preset', 'id' => 'fox'],
            ['kind' => 'mystery'],
        ];
        foreach ($avatars as $i => $avatar) {
            $ids[] = $this->postJson('/api/sessions/AVA234/requests', $this->payload($avatar, "key-$i"))
                ->assertCreated()->json('id');
        }
        $item = fn (string $id) => ['request_id' => $id, 'title' => 'x', 'media_source' => 'midi', 'pitch_adj' => 0];
        // Six filler items push a seventh photo request past the photo cut-off.
        $late = $this->postJson('/api/sessions/AVA234/requests', $this->payload(['kind' => 'photo', 'data' => $this->photo(200)], 'key-late'))
            ->json('id');
        $queue = [$item($ids[1]), $item($ids[2])];
        for ($i = 0; $i < 4; $i++) {
            $queue[] = $item((string) Str::uuid());
        }
        $queue[] = $item($late);

        $this->putJson('/api/sessions/AVA234/snapshot', [
            'queue_version' => 1,
            'now_playing' => $item($ids[0]),
            'queue' => $queue,
        ], ['Authorization' => "Bearer {$this->hostToken}"])->assertOk();

        $get = $this->getJson('/api/sessions/AVA234/snapshot')->assertOk();
        $get->assertJsonPath('now_playing.avatar.kind', 'photo');
        $get->assertJsonPath('queue.0.avatar', ['kind' => 'preset', 'id' => 'fox']);
        $get->assertJsonPath('queue.1.avatar', ['kind' => 'mystery']);
        $this->assertArrayNotHasKey('avatar', $get->json('queue.2'));
        // Past the first five queue items photos are left out to keep polls small.
        $this->assertArrayNotHasKey('avatar', $get->json('queue.6'));
    }

    public function test_my_requests_drop_photo_avatars_of_finished_songs(): void
    {
        $session = $this->makeSession();
        $guest = (string) Str::uuid();
        $photo = ['kind' => 'photo', 'data' => $this->photo(200)];
        $this->postJson('/api/sessions/AVA234/requests', $this->payload($photo, 'k1', $guest))->assertCreated();
        $done = $this->postJson('/api/sessions/AVA234/requests', $this->payload($photo, 'k2', $guest))->json('id');
        SongRequest::query()->whereKey($done)->update(['status' => 'Completed']);

        $mine = collect($this->getJson("/api/sessions/AVA234/guests/{$guest}/requests")->assertOk()->json('requests'))
            ->keyBy('id');
        $this->assertArrayNotHasKey('avatar', $mine[$done]['extra']);
        $this->assertSame('photo', $mine->firstWhere('status', 'Pending')['extra']['avatar']['kind']);
    }
}
