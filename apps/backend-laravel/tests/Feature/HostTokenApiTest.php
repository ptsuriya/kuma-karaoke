<?php

namespace Tests\Feature;

use App\Models\Session;
use App\Models\SongRequest;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

class HostTokenApiTest extends TestCase
{
    use RefreshDatabase;

    private function makeSessionWithToken(?string $token = null): array
    {
        $token = $token ?? Str::random(48);
        $session = Session::create([
            'join_code' => 'JOIN23',
            'queue_version' => 0,
            'status' => 'active',
            'host_token_hash' => hash('sha256', $token),
        ]);

        return [$session, $token];
    }

    private function submitPending(Session $session, string $key = 'key-1'): SongRequest
    {
        $payload = [
            'singer_name' => 'Somchai',
            'song_id' => 'song-123',
            'media_source' => 'midi',
            'pitch_adj' => 2,
            'tempo_adj' => 1.0,
            'idempotency_key' => $key,
        ];

        $response = $this->postJson("/api/sessions/{$session->join_code}/requests", $payload);
        $response->assertCreated();

        return SongRequest::query()->where('id', $response->json('id'))->firstOrFail();
    }

    public function test_no_authorization_header_returns_401(): void
    {
        [$session] = $this->makeSessionWithToken();
        $songRequest = $this->submitPending($session);

        $response = $this->patchJson(
            "/api/sessions/{$session->join_code}/requests/{$songRequest->id}",
            ['status' => 'Accepted'],
        );

        $response->assertStatus(401);
    }

    public function test_wrong_or_garbage_token_returns_401(): void
    {
        [$session] = $this->makeSessionWithToken();
        $songRequest = $this->submitPending($session);

        $response = $this->patchJson(
            "/api/sessions/{$session->join_code}/requests/{$songRequest->id}",
            ['status' => 'Accepted'],
            ['Authorization' => 'Bearer not-the-token'],
        );

        $response->assertStatus(401);
    }

    public function test_token_for_different_session_returns_401_not_403(): void
    {
        [$sessionA, $tokenA] = $this->makeSessionWithToken();
        $sessionB = Session::create([
            'join_code' => 'DIFF99',
            'queue_version' => 0,
            'status' => 'active',
            'host_token_hash' => hash('sha256', 'some-other-token-value'),
        ]);
        $songRequestB = $this->submitPending($sessionB, 'key-b');

        $response = $this->patchJson(
            "/api/sessions/{$sessionB->join_code}/requests/{$songRequestB->id}",
            ['status' => 'Accepted'],
            ['Authorization' => "Bearer {$tokenA}"],
        );

        $response->assertStatus(401);
    }

    public function test_actor_field_in_body_is_ignored_transition_decided_by_verified_roles(): void
    {
        [$session, $token] = $this->makeSessionWithToken();
        $songRequest = $this->submitPending($session);

        // Attempt a host-only transition while also sending actor=guest in body.
        // Host token => roles include host => should allow host transitions (Preparing is host-only).
        $response = $this->patchJson(
            "/api/sessions/{$session->join_code}/requests/{$songRequest->id}",
            ['status' => 'Accepted', 'actor' => 'guest'],
            ['Authorization' => "Bearer {$token}"],
        );

        // Accepted is allowed by roles resolved from token (host/admin context) via our logic.
        // In our implementation we try roles from token; token gives ['host','admin'] so admin/remote allowed for Accepted? 
        // RequestStateMachine: 'Accepted' allowed actors are ['remote','admin'] (see match). So host alone is not enough.
        // But spec says "transition is permitted only if the roles attribute set by middleware intersects roles RequestStateMachine already requires...". 
        // So for Accepted, required actors are remote/admin; middleware sets ['host','admin'] => intersection has 'admin' => allowed. Yes.
        $response->assertStatus(200);
        $this->assertSame('Accepted', $songRequest->fresh()->status);
    }

    public function test_youtube_key_stops_at_six_steps(): void
    {
        $session = Session::create([
            'join_code' => 'JOIN23',
            'queue_version' => 0,
            'status' => 'active',
            'host_token_hash' => hash('sha256', 'token'),
        ]);

        $payload = [
            'singer_name' => 'Somchai',
            'song_id' => 'dQw4w9WgXcQ',
            'media_source' => 'youtube',
            'pitch_adj' => 7,
            'tempo_adj' => 1.0,
            'idempotency_key' => 'yt-key-1',
        ];

        $response = $this->postJson("/api/sessions/{$session->join_code}/requests", $payload);
        $response->assertStatus(422);
        $this->postJson("/api/sessions/{$session->join_code}/requests", ['pitch_adj' => -6] + $payload)
            ->assertCreated()
            ->assertJsonPath('pitch_adj', -6);
    }

    public function test_youtube_with_float_pitch_adj_returns_422(): void
    {
        $session = Session::create([
            'join_code' => 'JOIN23',
            'queue_version' => 0,
            'status' => 'active',
            'host_token_hash' => hash('sha256', 'token'),
        ]);

        $response = $this->postJson("/api/sessions/{$session->join_code}/requests", [
            'singer_name' => 'Somchai',
            'song_id' => 'dQw4w9WgXcQ',
            'media_source' => 'youtube',
            'pitch_adj' => 1.5,
            'tempo_adj' => 1.0,
            'idempotency_key' => 'yt-key-float',
        ]);
        $response->assertStatus(422);
    }

    public function test_youtube_with_boolean_pitch_adj_returns_422(): void
    {
        // filter_var(true, FILTER_VALIDATE_INT) === 1, and Laravel's
        // 'integer'/'between' rules accept true too - a naive is_numeric()
        // check would miss this case entirely.
        $session = Session::create([
            'join_code' => 'JOIN23',
            'queue_version' => 0,
            'status' => 'active',
            'host_token_hash' => hash('sha256', 'token'),
        ]);

        $response = $this->postJson("/api/sessions/{$session->join_code}/requests", [
            'singer_name' => 'Somchai',
            'song_id' => 'dQw4w9WgXcQ',
            'media_source' => 'youtube',
            'pitch_adj' => true,
            'tempo_adj' => 1.0,
            'idempotency_key' => 'yt-key-bool',
        ]);
        $response->assertStatus(422);
    }

    public function test_session_response_never_includes_the_host_token_hash(): void
    {
        $created = $this->postJson('/api/sessions', []);
        $created->assertCreated();
        $this->assertArrayNotHasKey('host_token_hash', $created->json());
        $this->assertArrayHasKey('host_token', $created->json());

        $session = Session::query()->where('join_code', $created->json('join_code'))->firstOrFail();
        $shown = $this->getJson("/api/sessions/{$session->join_code}");
        $shown->assertOk();
        $this->assertArrayNotHasKey('host_token_hash', $shown->json());
        $this->assertArrayNotHasKey('host_token', $shown->json());
    }
}
