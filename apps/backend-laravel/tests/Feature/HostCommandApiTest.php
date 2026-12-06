<?php

namespace Tests\Feature;

use App\Models\HostCommand;
use App\Models\Session;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

class HostCommandApiTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{0: Session, 1: string}
     */
    private function makeSession(string $code, ?string $token = null): array
    {
        $token ??= Str::random(48);
        $session = Session::create([
            'join_code' => $code,
            'queue_version' => 0,
            'status' => 'active',
            'host_token_hash' => hash('sha256', $token),
        ]);

        return [$session, $token];
    }

    /**
     * @return array<string, string>
     */
    private function hostAuth(string $token): array
    {
        return ['Authorization' => "Bearer {$token}"];
    }

    /**
     * @return array<string, mixed>
     */
    private function commandPayload(string $type = 'skip'): array
    {
        return [
            'type' => $type,
            'request_id' => $type === 'skip' ? null : (string) Str::uuid(),
            'to_index' => $type === 'move' ? 2 : null,
            'expected_queue_version' => 4,
        ];
    }

    public function test_host_can_create_a_command(): void
    {
        [$session, $token] = $this->makeSession('CMD234');
        $requestId = (string) Str::uuid();

        $response = $this->postJson(
            "/api/sessions/{$session->join_code}/commands",
            [
                'type' => 'remove',
                'request_id' => $requestId,
                'expected_queue_version' => 4,
            ],
            $this->hostAuth($token),
        );

        $response->assertCreated()
            ->assertJsonPath('type', 'remove')
            ->assertJsonPath('request_id', $requestId)
            ->assertJsonPath('expected_queue_version', 4)
            ->assertJsonPath('acked', false);

        $this->assertDatabaseHas('host_commands', [
            'id' => $response->json('id'),
            'session_id' => $session->id,
            'request_id' => $requestId,
            'acked' => false,
        ]);
    }

    public function test_remove_and_move_require_their_command_arguments(): void
    {
        [$session, $token] = $this->makeSession('CMD235');

        $this->postJson(
            "/api/sessions/{$session->join_code}/commands",
            ['type' => 'remove', 'expected_queue_version' => 0],
            $this->hostAuth($token),
        )->assertUnprocessable()
            ->assertJsonValidationErrors(['request_id']);

        $this->postJson(
            "/api/sessions/{$session->join_code}/commands",
            ['type' => 'move', 'expected_queue_version' => 0],
            $this->hostAuth($token),
        )->assertUnprocessable()
            ->assertJsonValidationErrors(['request_id', 'to_index']);
    }

    public function test_after_filter_returns_only_newest_unacked_commands_in_id_order(): void
    {
        [$session, $token] = $this->makeSession('CMD236');
        $ids = [];

        foreach (['skip', 'remove', 'move'] as $type) {
            $response = $this->postJson(
                "/api/sessions/{$session->join_code}/commands",
                $this->commandPayload($type),
                $this->hostAuth($token),
            );
            $response->assertCreated();
            $ids[] = $response->json('id');
        }

        $response = $this->getJson(
            "/api/sessions/{$session->join_code}/commands?after={$ids[0]}",
            $this->hostAuth($token),
        );

        $response->assertOk();
        $this->assertSame([$ids[1], $ids[2]], $response->json('*.id'));
    }

    public function test_acknowledged_command_is_excluded_from_later_get(): void
    {
        [$session, $token] = $this->makeSession('CMD237');
        $first = $this->postJson(
            "/api/sessions/{$session->join_code}/commands",
            $this->commandPayload(),
            $this->hostAuth($token),
        )->assertCreated();
        $second = $this->postJson(
            "/api/sessions/{$session->join_code}/commands",
            $this->commandPayload(),
            $this->hostAuth($token),
        )->assertCreated();

        $this->postJson(
            "/api/sessions/{$session->join_code}/commands/{$first->json('id')}/ack",
            [],
            $this->hostAuth($token),
        )->assertOk()
            ->assertJsonPath('acked', true);

        $response = $this->getJson(
            "/api/sessions/{$session->join_code}/commands?after=0",
            $this->hostAuth($token),
        );

        $response->assertOk();
        $this->assertSame([$second->json('id')], $response->json('*.id'));
        $this->assertTrue((bool) HostCommand::query()->findOrFail($first->json('id'))->acked);
    }

    public function test_host_token_cannot_read_or_ack_another_sessions_commands(): void
    {
        [$sessionA, $tokenA] = $this->makeSession('CMDAAA');
        [$sessionB, $tokenB] = $this->makeSession('CMDBBB');
        $commandB = $this->postJson(
            "/api/sessions/{$sessionB->join_code}/commands",
            $this->commandPayload(),
            $this->hostAuth($tokenB),
        )->assertCreated();

        $this->getJson(
            "/api/sessions/{$sessionB->join_code}/commands?after=0",
            $this->hostAuth($tokenA),
        )->assertUnauthorized();

        $this->postJson(
            "/api/sessions/{$sessionA->join_code}/commands/{$commandB->json('id')}/ack",
            [],
            $this->hostAuth($tokenA),
        )->assertNotFound();

        $this->postJson(
            "/api/sessions/{$sessionB->join_code}/commands/{$commandB->json('id')}/ack",
            [],
            $this->hostAuth($tokenA),
        )->assertUnauthorized();

        $this->assertDatabaseHas('host_commands', [
            'id' => $commandB->json('id'),
            'session_id' => $sessionB->id,
            'acked' => false,
        ]);
    }
}
