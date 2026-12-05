<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class SchemaTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array<string, array<int, string>>
     */
    public static function tables(): array
    {
        return [
            'sessions' => [
                'id', 'join_code', 'host_device_id', 'queue_version', 'status',
                'created_at', 'updated_at',
            ],
            'guests' => [
                'id', 'session_id', 'display_name', 'created_at',
            ],
            'song_requests' => [
                'id', 'session_id', 'guest_id', 'singer_name', 'song_id',
                'media_source', 'pitch_adj', 'tempo_adj', 'status',
                'idempotency_key', 'source', 'requested_at', 'extra',
            ],
            'library_items' => [
                'id', 'song_id', 'title', 'artist', 'media_source', 'metadata',
            ],
            'judges' => [
                'id', 'session_id', 'display_name', 'auth_token_hash',
            ],
            'judge_scores' => [
                'id', 'session_id', 'judge_id', 'request_id', 'score', 'submitted_at',
            ],
        ];
    }

    public function test_all_tables_exist_with_expected_columns(): void
    {
        foreach (self::tables() as $table => $columns) {
            $this->assertTrue(
                Schema::hasTable($table),
                "Expected table [{$table}] to exist."
            );

            foreach ($columns as $column) {
                $this->assertTrue(
                    Schema::hasColumn($table, $column),
                    "Expected column [{$table}.{$column}] to exist."
                );
            }
        }
    }
}
