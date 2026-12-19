<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** A phone's admin access, issued for the right admin PIN. Only the SHA-256 is stored. */
class AdminToken extends Model
{
    protected $fillable = ['session_id', 'token_hash', 'expires_at'];

    protected $hidden = ['token_hash'];

    protected function casts(): array
    {
        return ['expires_at' => 'datetime'];
    }
}
