<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('song_requests', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('session_id')->constrained()->cascadeOnDelete();
            $table->foreignUuid('guest_id')->nullable()->constrained()->nullOnDelete();
            $table->string('singer_name');
            $table->string('song_id');
            $table->string('media_source');
            $table->integer('pitch_adj')->default(0);
            $table->decimal('tempo_adj', 4, 2)->default(1.0);
            $table->string('status')->default('Pending');
            $table->string('idempotency_key');
            $table->string('source')->default('lan');
            $table->timestamp('requested_at')->useCurrent();
            $table->json('extra')->nullable();

            $table->unique(['session_id', 'idempotency_key']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('song_requests');
    }
};
