<?php

namespace Tests\Feature;

use App\Models\Session;
use App\Models\SongRequest;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

class SongRequestApiTest extends TestCase
{
    use RefreshDatabase;

    private string $hostToken;

    private function makeSession(): Session
    {
        $this->hostToken = Str::random(48);

        return Session::create([
            'join_code' => 'JOIN23',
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

    /**
     * @return array<string, mixed>
     */
    private function payload(string $idempotencyKey = 'key-1'): array
    {
        return [
            'singer_name' => 'Somchai',
            'song_id' => 'song-123',
            'media_source' => 'midi',
            'pitch_adj' => 2,
            'tempo_adj' => 1.0,
            'idempotency_key' => $idempotencyKey,
        ];
    }

    private function submit(Session $session, string $key = 'key-1'): SongRequest
    {
        $this->postJson("/api/sessions/{$session->join_code}/requests", $this->payload($key))
            ->assertCreated();

        return SongRequest::query()
            ->where('session_id', $session->id)
            ->where('idempotency_key', $key)
            ->firstOrFail();
    }

    public function test_submit_request_is_idempotent(): void
    {
        $session = $this->makeSession();

        $first = $this->postJson("/api/sessions/{$session->join_code}/requests", $this->payload());
        $first->assertCreated();
        $first->assertJsonPath('status', 'Pending');
        $first->assertJsonPath('queue_version', 1);

        $id = $first->json('id');

        $replay = $this->postJson("/api/sessions/{$session->join_code}/requests", $this->payload());
        $replay->assertOk();
        $replay->assertJsonPath('id', $id);
        $replay->assertJsonPath('queue_version', 1);

        $this->assertSame(
            1,
            SongRequest::query()->where('session_id', $session->id)->count(),
            'A replayed idempotency_key must not create a second row.'
        );
        $this->assertSame(1, $session->fresh()->queue_version);
    }

    public function test_list_requests_ordered_by_requested_at(): void
    {
        $session = $this->makeSession();
        $this->submit($session, 'key-a');

        $second = SongRequest::create([
            'session_id' => $session->id,
            'singer_name' => 'Malee',
            'song_id' => 'song-456',
            'media_source' => 'youtube',
            'pitch_adj' => 0,
            'tempo_adj' => 1.0,
            'status' => 'Pending',
            'idempotency_key' => 'key-b',
            'requested_at' => now()->addMinute(),
        ]);

        $response = $this->getJson(
            "/api/sessions/{$session->join_code}/requests",
            $this->hostAuth(),
        );
        $response->assertOk();
        $this->assertSame('key-a', $response->json('0.idempotency_key'));
        $this->assertSame($second->id, $response->json('1.id'));
    }

    public function test_illegal_transition_is_rejected(): void
    {
        $session = $this->makeSession();
        $songRequest = $this->submit($session);

        $response = $this->patchJson(
            "/api/sessions/{$session->join_code}/requests/{$songRequest->id}",
            ['status' => 'Playing', 'actor' => 'host'],
            $this->hostAuth(),
        );

        $response->assertStatus(422);
        $response->assertJsonPath('error', 'illegal_transition');
        $response->assertJsonPath('reason', 'illegal-pair');

        $this->assertSame('Pending', $songRequest->fresh()->status);
    }

    public function test_actor_field_in_body_is_ignored(): void
    {
        // Per docs/specs/lan-hub.md §A, `actor` is no longer read from the
        // request body; authority comes only from the verified token's
        // roles. A valid host token covers both roles, so this transition
        // succeeds even though the body claims an unprivileged actor.
        $session = $this->makeSession();
        $songRequest = $this->submit($session);

        $response = $this->patchJson(
            "/api/sessions/{$session->join_code}/requests/{$songRequest->id}",
            ['status' => 'Accepted', 'actor' => 'guest'],
            $this->hostAuth(),
        );

        $response->assertOk();
        $this->assertSame('Accepted', $songRequest->fresh()->status);
    }

    public function test_stale_expected_queue_version_is_rejected(): void
    {
        $session = $this->makeSession();
        $songRequest = $this->submit($session);

        $response = $this->patchJson(
            "/api/sessions/{$session->join_code}/requests/{$songRequest->id}",
            [
                'status' => 'Accepted',
                'actor' => 'admin',
                'expected_queue_version' => 0,
            ],
            $this->hostAuth(),
        );

        $response->assertStatus(409);
        $response->assertJsonPath('error', 'stale_command');
        $response->assertJsonPath('current_queue_version', 1);

        $this->assertSame('Pending', $songRequest->fresh()->status);
    }

    public function test_happy_path_full_status_sequence(): void
    {
        $session = $this->makeSession();
        $songRequest = $this->submit($session);

        $expected = [
            ['Accepted', 'admin'],
            ['Queued', 'admin'],
            ['Preparing', 'host'],
            ['Ready', 'host'],
            ['Playing', 'host'],
            ['Completed', 'host'],
        ];

        foreach ($expected as [$status, $actor]) {
            $this->patchJson(
                "/api/sessions/{$session->join_code}/requests/{$songRequest->id}",
                [
                    'status' => $status,
                    'actor' => $actor,
                    'expected_queue_version' => 1,
                ],
                $this->hostAuth(),
            )->assertOk()->assertJsonPath('status', $status);
        }

        $this->assertSame('Completed', $songRequest->fresh()->status);
    }
}
