<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('judge_scores', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('session_id')->constrained()->cascadeOnDelete();
            $table->foreignUuid('judge_id')->constrained()->cascadeOnDelete();
            $table->foreignUuid('request_id')->constrained('song_requests')->cascadeOnDelete();
            $table->decimal('score', 5, 2);
            $table->timestamp('submitted_at')->useCurrent();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('judge_scores');
    }
};
