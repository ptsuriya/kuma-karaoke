<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Session extends Model
{
    use HasFactory, HasUuids;

    protected $fillable = [
        'join_code',
        'host_device_id',
        'queue_version',
        'status',
        'host_token_hash',
        'snapshot',
        'snapshot_at',
        'guest_request_limit',
    ];

    /** Never serialize the stored hash into a JSON response. */
    protected $hidden = ['host_token_hash', 'admin_pin_hash', 'admin_pin_failures', 'admin_pin_locked_until'];

    protected function casts(): array
    {
        return [
            'queue_version' => 'integer',
            'snapshot' => 'array',
            'snapshot_at' => 'datetime',
            'guest_request_limit' => 'integer',
            'admin_pin_failures' => 'integer',
            'admin_pin_locked_until' => 'datetime',
        ];
    }

    public function guests(): HasMany
    {
        return $this->hasMany(Guest::class);
    }

    public function songRequests(): HasMany
    {
        return $this->hasMany(SongRequest::class);
    }

    public function judges(): HasMany
    {
        return $this->hasMany(Judge::class);
    }
}
