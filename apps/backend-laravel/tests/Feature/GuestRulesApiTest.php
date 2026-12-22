<?php

namespace Tests\Feature;

use App\Models\HostCommand;
use App\Models\Session;
use App\Models\SongRequest;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

/** G5: guest request limit, guest cancel/control, admin PIN. */
class GuestRulesApiTest extends TestCase
{
    use RefreshDatabase;

    /** @return array{0: Session, 1: string} */
    private function makeSession(string $code = 'G5ROOM'): array
    {
        $token = Str::random(48);
        $session = Session::create([
            'join_code' => $code,
            'queue_version' => 0,
            'status' => 'active',
            'host_token_hash' => hash('sha256', $token),
        ]);

        return [$session, $token];
    }

    private function ask(Session $session, string $guestId, string $key): \Illuminate\Testing\TestResponse
    {
        return $this->postJson("/api/sessions/{$session->join_code}/requests", [
            'singer_name' => 'แขก',
            'song_id' => 'A/'.$key,
            'media_source' => 'midi',
            'pitch_adj' => 0,
            'idempotency_key' => $key,
            'guest_id' => $guestId,
        ]);
    }

    public function test_a_guest_is_stopped_at_the_limit_with_a_thai_message(): void
    {
        [$session] = $this->makeSession();
        $guest = (string) Str::uuid();

        foreach (['k1', 'k2', 'k3'] as $key) {
            $this->ask($session, $guest, $key)->assertCreated();
        }
        $this->ask($session, $guest, 'k4')
            ->assertStatus(429)
            ->assertJsonPath('error', 'guest_limit')
            ->assertJsonPath('limit', 3);
        // Retrying an accepted request is not a new one.
        $this->ask($session, $guest, 'k1')->assertOk();
        // Another guest is not affected.
        $this->ask($session, (string) Str::uuid(), 'k5')->assertCreated();
    }

    public function test_tempo_is_optional_and_defaults_to_normal_speed(): void
    {
        [$session] = $this->makeSession();
        $this->ask($session, (string) Str::uuid(), 'k1')->assertCreated();
        $this->assertEquals(1.0, (float) SongRequest::query()->firstOrFail()->tempo_adj);
    }

    public function test_songs_the_host_played_or_dropped_stop_counting(): void
    {
        [$session, $token] = $this->makeSession();
        $guest = (string) Str::uuid();
        $ids = [];
        foreach (['k1', 'k2', 'k3'] as $key) {
            $ids[] = $this->ask($session, $guest, $key)->json('id');
        }
        SongRequest::query()->whereIn('id', $ids)->update(['status' => 'Queued']);
        // The host's queue now holds only the third song; the first is playing.
        $session->snapshot = [
            'queue_version' => 1,
            'now_playing' => ['request_id' => $ids[0], 'title' => 'a', 'media_source' => 'midi'],
            'queue' => [['request_id' => $ids[2], 'title' => 'c', 'media_source' => 'midi']],
        ];
        $session->save();

        $this->getJson("/api/sessions/{$session->join_code}/guests/{$guest}/requests")
            ->assertOk()
            ->assertJsonPath('waiting', 1)
            ->assertJsonPath('limit', 3)
            ->assertJsonPath('now_playing_request_id', $ids[0]);
        $this->ask($session, $guest, 'k4')->assertCreated();
    }

    public function test_the_host_can_change_the_limit(): void
    {
        [$session, $token] = $this->makeSession();
        $this->putJson("/api/sessions/{$session->join_code}/guest-rules", ['request_limit' => 1])
            ->assertUnauthorized();
        $this->withToken($token)
            ->putJson("/api/sessions/{$session->join_code}/guest-rules", ['request_limit' => 1])
            ->assertOk()
            ->assertJsonPath('request_limit', 1);
        $guest = (string) Str::uuid();
        $this->ask($session, $guest, 'k1')->assertCreated();
        $this->ask($session, $guest, 'k2')->assertStatus(429);
    }

    public function test_a_guest_cancels_only_their_own_waiting_song(): void
    {
        [$session] = $this->makeSession();
        $guest = (string) Str::uuid();
        $id = $this->ask($session, $guest, 'k1')->json('id');
        $url = "/api/sessions/{$session->join_code}/requests/{$id}/cancel";

        $this->postJson($url, ['guest_id' => (string) Str::uuid()])->assertNotFound();
        $this->postJson($url, ['guest_id' => $guest])->assertOk()->assertJsonPath('status', 'Cancelled');
        // Still Pending on the host side, so no remove command is needed.
        $this->assertSame(0, HostCommand::query()->count());
        $this->postJson($url, ['guest_id' => $guest])->assertStatus(422);
    }

    public function test_cancelling_a_queued_song_tells_the_desktop_to_remove_it(): void
    {
        [$session] = $this->makeSession();
        $guest = (string) Str::uuid();
        $id = $this->ask($session, $guest, 'k1')->json('id');
        SongRequest::query()->whereKey($id)->update(['status' => 'Queued']);

        $this->postJson("/api/sessions/{$session->join_code}/requests/{$id}/cancel", ['guest_id' => $guest])
            ->assertOk();
        $command = HostCommand::query()->firstOrFail();
        $this->assertSame('remove', $command->type);
        $this->assertSame($id, $command->request_id);
    }

    public function test_a_guest_controls_their_song_only_while_it_plays(): void
    {
        [$session] = $this->makeSession();
        $guest = (string) Str::uuid();
        $id = $this->ask($session, $guest, 'k1')->json('id');
        $url = "/api/sessions/{$session->join_code}/requests/{$id}/control";

        $this->postJson($url, ['guest_id' => $guest, 'action' => 'pause'])
            ->assertStatus(409)
            ->assertJsonPath('error', 'not_playing');

        $session->snapshot = [
            'queue_version' => 1,
            'now_playing' => ['request_id' => $id, 'title' => 'a', 'media_source' => 'midi'],
            'queue' => [],
        ];
        $session->save();

        $this->postJson($url, ['guest_id' => (string) Str::uuid(), 'action' => 'pause'])->assertNotFound();
        $this->postJson($url, ['guest_id' => $guest, 'action' => 'shutdown'])->assertStatus(422);
        $this->postJson($url, ['guest_id' => $guest, 'action' => 'guide_off'])
            ->assertStatus(202)
            ->assertJsonPath('type', 'guest_guide_off');
        $this->assertSame($id, HostCommand::query()->firstOrFail()->request_id);
    }

    public function test_a_guest_sets_the_key_of_their_own_song_while_it_waits_or_plays(): void
    {
        [$session] = $this->makeSession();
        $guest = (string) Str::uuid();
        $id = $this->ask($session, $guest, 'k1')->json('id');
        $url = "/api/sessions/{$session->join_code}/requests/{$id}/control";

        $this->postJson($url, ['guest_id' => $guest, 'action' => 'key', 'value' => 3])->assertStatus(202);
        $command = HostCommand::query()->firstOrFail();
        $this->assertSame('guest_key', $command->type);
        $this->assertSame(['value' => 3], $command->payload);
        $this->getJson("/api/sessions/{$session->join_code}/guests/{$guest}/requests")
            ->assertJsonPath('requests.0.pitch_adj', 3);

        $this->postJson($url, ['guest_id' => (string) Str::uuid(), 'action' => 'key', 'value' => 1])->assertNotFound();
        $this->postJson($url, ['guest_id' => $guest, 'action' => 'key'])->assertStatus(422);
        $this->postJson($url, ['guest_id' => $guest, 'action' => 'key', 'value' => 7])->assertStatus(422);

        SongRequest::query()->whereKey($id)->update(['status' => 'Completed']);
        $this->postJson($url, ['guest_id' => $guest, 'action' => 'key', 'value' => 1])->assertStatus(409);
    }

    public function test_the_admin_pin_gives_queue_control_but_not_host_powers(): void
    {
        [$session, $token] = $this->makeSession();
        $login = "/api/sessions/{$session->join_code}/admin-login";

        $this->postJson($login, ['pin' => '1234'])->assertNotFound()->assertJsonPath('error', 'pin_not_set');
        $this->withToken($token)
            ->putJson("/api/sessions/{$session->join_code}/guest-rules", ['admin_pin' => '1234'])
            ->assertOk()
            ->assertJsonPath('admin_pin_set', true);
        $this->assertNotSame('1234', $session->refresh()->admin_pin_hash);
        $this->assertArrayNotHasKey('admin_pin_hash', $session->toArray());

        $this->postJson($login, ['pin' => '0000'])->assertUnauthorized()->assertJsonPath('attempts_left', 4);
        $admin = $this->postJson($login, ['pin' => '1234'])->assertOk()->json('token');
        $this->assertIsString($admin);

        $this->withToken($admin)
            ->postJson("/api/sessions/{$session->join_code}/commands", [
                'type' => 'skip',
                'expected_queue_version' => 0,
            ])
            ->assertCreated();
        $this->withToken($admin)
            ->putJson("/api/sessions/{$session->join_code}/guest-rules", ['request_limit' => 9])
            ->assertUnauthorized();
        $this->withToken($admin)
            ->putJson("/api/sessions/{$session->join_code}/snapshot", ['queue_version' => 0, 'now_playing' => null, 'queue' => []])
            ->assertUnauthorized();

        // A new PIN signs phones out.
        $this->withToken($token)
            ->putJson("/api/sessions/{$session->join_code}/guest-rules", ['admin_pin' => '5678'])
            ->assertOk();
        $this->withToken($admin)
            ->postJson("/api/sessions/{$session->join_code}/commands", ['type' => 'skip', 'expected_queue_version' => 0])
            ->assertUnauthorized();
    }

    public function test_five_wrong_pins_lock_the_login(): void
    {
        [$session, $token] = $this->makeSession();
        $this->withToken($token)
            ->putJson("/api/sessions/{$session->join_code}/guest-rules", ['admin_pin' => '1234'])
            ->assertOk();
        $login = "/api/sessions/{$session->join_code}/admin-login";

        foreach (range(1, 4) as $attempt) {
            $this->postJson($login, ['pin' => '9999'])->assertUnauthorized();
        }
        $this->postJson($login, ['pin' => '9999'])->assertStatus(423)->assertJsonPath('error', 'pin_locked');
        // Even the right PIN waits out the lock.
        $this->postJson($login, ['pin' => '1234'])->assertStatus(423);

        $this->travel(6)->minutes();
        $this->postJson($login, ['pin' => '1234'])->assertOk();
    }

    public function test_an_expired_admin_token_is_refused(): void
    {
        [$session, $token] = $this->makeSession();
        $this->withToken($token)
            ->putJson("/api/sessions/{$session->join_code}/guest-rules", ['admin_pin' => '1234'])
            ->assertOk();
        $admin = $this->postJson("/api/sessions/{$session->join_code}/admin-login", ['pin' => '1234'])->json('token');

        $this->travel(13)->hours();
        $this->withToken($admin)
            ->getJson("/api/sessions/{$session->join_code}/requests")
            ->assertUnauthorized();
    }
}
