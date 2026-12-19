<?php

namespace Tests\Feature;

use App\Models\Session;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

/** Tablet admin settings: `setting` commands and the settings in the snapshot. */
class HostSettingsApiTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{0: Session, 1: string}
     */
    private function makeSession(string $code): array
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

    private function setting(string $code, string $token, mixed $payload)
    {
        return $this->postJson("/api/sessions/{$code}/commands", [
            'type' => 'setting',
            'expected_queue_version' => 0,
            'payload' => $payload,
        ], ['Authorization' => "Bearer {$token}"]);
    }

    public function test_setting_command_keeps_a_valid_key_and_value(): void
    {
        [$session, $token] = $this->makeSession('SET234');

        $this->setting('SET234', $token, ['key' => 'volume', 'value' => 70])
            ->assertCreated()
            ->assertJsonPath('type', 'setting')
            ->assertJsonPath('payload', ['key' => 'volume', 'value' => 70]);
        $this->setting('SET234', $token, ['key' => 'theme', 'value' => 'christmas'])->assertCreated();
        $this->setting('SET234', $token, ['key' => 'tempo', 'value' => 1.1])->assertCreated();

        $this->getJson('/api/sessions/SET234/commands', ['Authorization' => "Bearer {$token}"])
            ->assertOk()
            ->assertJsonPath('0.payload.key', 'volume')
            ->assertJsonPath('1.payload.value', 'christmas')
            ->assertJsonPath('2.payload.value', 1.1);
    }

    public function test_setting_command_refuses_unknown_keys_and_values_out_of_range(): void
    {
        [, $token] = $this->makeSession('SET345');

        $this->setting('SET345', $token, ['key' => 'volume', 'value' => 150])->assertStatus(422);
        $this->setting('SET345', $token, ['key' => 'pitch', 'value' => '2'])->assertStatus(422);
        $this->setting('SET345', $token, ['key' => 'theme', 'value' => 'hacker'])->assertStatus(422);
        $this->setting('SET345', $token, ['key' => 'shell', 'value' => 'rm -rf'])->assertStatus(422);
        $this->setting('SET345', $token, null)->assertStatus(422);
        $this->assertDatabaseCount('host_commands', 0);
    }

    public function test_settings_command_needs_the_host_or_admin_token(): void
    {
        [, $token] = $this->makeSession('SET456');

        $this->postJson('/api/sessions/SET456/commands', [
            'type' => 'setting',
            'expected_queue_version' => 0,
            'payload' => ['key' => 'volume', 'value' => 10],
        ])->assertUnauthorized();
        $this->setting('SET456', 'wrong-token', ['key' => 'volume', 'value' => 10])->assertUnauthorized();
        $this->assertNotEmpty($token);
    }

    public function test_snapshot_carries_cleaned_settings(): void
    {
        [, $token] = $this->makeSession('SET567');

        $this->putJson('/api/sessions/SET567/snapshot', [
            'queue_version' => 1,
            'now_playing' => null,
            'queue' => [],
            'settings' => [
                'volume' => 80,
                'pitch' => 2,
                'theme' => 'ocean',
                'guide' => true,
                'source' => 'midi',
                'reverb' => 999,
                'secret' => 'x',
                'eq_presets' => ['ปกติ', 'เบสแน่น', 5],
                'drum_kits' => [['program' => 0, 'name' => 'ลูกทุ่ง'], ['program' => 300, 'name' => 'bad']],
            ],
        ], ['Authorization' => "Bearer {$token}"])->assertOk();

        $settings = $this->getJson('/api/sessions/SET567/snapshot')->assertOk()->json('settings');
        $this->assertSame(80, $settings['volume']);
        $this->assertSame(2, $settings['pitch']);
        $this->assertSame('ocean', $settings['theme']);
        $this->assertTrue($settings['guide']);
        $this->assertArrayNotHasKey('reverb', $settings);
        $this->assertArrayNotHasKey('secret', $settings);
        $this->assertSame(['ปกติ', 'เบสแน่น'], $settings['eq_presets']);
        $this->assertSame([['program' => 0, 'name' => 'ลูกทุ่ง']], $settings['drum_kits']);
    }
}
