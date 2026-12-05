<?php

namespace Tests\Feature;

use App\Models\Session;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class SessionApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_create_session_generates_unique_join_code(): void
    {
        $first = $this->postJson('/api/sessions');
        $first->assertCreated();
        $first->assertJsonPath('status', 'active');
        $first->assertJsonPath('queue_version', 0);

        $code = $first->json('join_code');
        $this->assertMatchesRegularExpression('/^[A-Z2-9]{6}$/', $code);

        $second = $this->postJson('/api/sessions');
        $second->assertCreated();
        $this->assertNotSame($code, $second->json('join_code'));
    }

    public function test_lookup_session_by_join_code(): void
    {
        $session = Session::create([
            'join_code' => 'ABC234',
            'queue_version' => 0,
            'status' => 'active',
        ]);

        $this->getJson("/api/sessions/{$session->join_code}")
            ->assertOk()
            ->assertJsonPath('id', $session->id)
            ->assertJsonPath('join_code', 'ABC234');
    }

    public function test_lookup_unknown_or_inactive_session_returns_404(): void
    {
        $this->getJson('/api/sessions/ZZZZZZ')->assertNotFound();

        Session::create([
            'join_code' => 'OLD234',
            'queue_version' => 0,
            'status' => 'closed',
        ]);

        $this->getJson('/api/sessions/OLD234')->assertNotFound();
    }
}
