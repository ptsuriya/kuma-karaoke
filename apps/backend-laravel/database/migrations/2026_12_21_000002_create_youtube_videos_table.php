<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Clips imported from chosen karaoke channels, searched without the API.
        Schema::create('youtube_videos', function (Blueprint $table) {
            $table->string('video_id', 32)->primary();
            $table->string('title', 255);
            $table->string('channel_title', 255);
            $table->string('channel_id', 64)->index();
            $table->string('search_key', 1024);
            $table->timestamp('published_at')->nullable();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('youtube_videos');
    }
};
