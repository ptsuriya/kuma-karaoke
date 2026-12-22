<?php

namespace Tests\Feature;

use App\Models\Session;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

/** A party shares one Wi-Fi address, so limits must count phones, not addresses. */
class RateLimitApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_phones_polling_their_songs_do_not_stop_another_guest_from_asking(): void
    {
        Session::create(['join_code' => 'PARTY1', 'queue_version' => 0, 'status' => 'active', 'host_token_hash' => 'x']);

        // One minute of twelve phones, each asking every four seconds.
        foreach (range(1, 12) as $ignored) {
            $guest = (string) Str::uuid();
            foreach (range(1, 15) as $poll) {
                $this->getJson("/api/sessions/PARTY1/guests/{$guest}/requests")->assertOk();
            }
        }

        $this->postJson('/api/sessions/PARTY1/requests', [
            'singer_name' => 'ก',
            'song_id' => 'NCN/0001',
            'media_source' => 'midi',
            'pitch_adj' => 0,
            'idempotency_key' => 'k1',
            'guest_id' => (string) Str::uuid(),
        ])->assertCreated();
    }

    public function test_one_phone_is_still_limited(): void
    {
        Session::create(['join_code' => 'PARTY2', 'queue_version' => 0, 'status' => 'active', 'host_token_hash' => 'x']);
        $url = '/api/sessions/PARTY2/guests/'.Str::uuid().'/requests';
        foreach (range(1, 60) as $ignored) {
            $this->getJson($url)->assertOk();
        }
        $this->getJson($url)->assertStatus(429);
    }
}
