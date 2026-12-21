<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class YoutubeVideo extends Model
{
    protected $primaryKey = 'video_id';

    protected $keyType = 'string';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['video_id', 'title', 'channel_title', 'channel_id', 'search_key', 'published_at'];
}
