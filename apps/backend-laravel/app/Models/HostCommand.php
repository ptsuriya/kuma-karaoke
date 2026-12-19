<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class HostCommand extends Model
{
    use HasFactory;

    protected $fillable = [
        'session_id',
        'type',
        'request_id',
        'to_index',
        'expected_queue_version',
        'acked',
        'payload',
    ];

    protected function casts(): array
    {
        return [
            'to_index' => 'integer',
            'expected_queue_version' => 'integer',
            'acked' => 'boolean',
            'payload' => 'array',
        ];
    }

    public function session(): BelongsTo
    {
        return $this->belongsTo(Session::class);
    }
}
