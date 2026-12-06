<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class LibraryItem extends Model
{
    use HasFactory, HasUuids;

    public $timestamps = false;

    protected $fillable = [
        'song_id',
        'title',
        'artist',
        'media_source',
        'metadata',
        'last_upload_id',
    ];

    protected function casts(): array
    {
        return [
            'metadata' => 'array',
        ];
    }
}
