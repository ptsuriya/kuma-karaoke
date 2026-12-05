<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class SongRequest extends Model
{
    use HasFactory, HasUuids;

    public $timestamps = false;

    protected $fillable = [
        'session_id',
        'guest_id',
        'singer_name',
        'song_id',
        'media_source',
        'pitch_adj',
        'tempo_adj',
        'status',
        'idempotency_key',
        'source',
        'requested_at',
        'extra',
    ];

    protected function casts(): array
    {
        return [
            'pitch_adj' => 'integer',
            'tempo_adj' => 'decimal:2',
            'requested_at' => 'datetime',
            'extra' => 'array',
        ];
    }

    public function session(): BelongsTo
    {
        return $this->belongsTo(Session::class);
    }

    public function guest(): BelongsTo
    {
        return $this->belongsTo(Guest::class);
    }
}
