<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('host_commands', function (Blueprint $table) {
            $table->id();
            $table->foreignUuid('session_id')->constrained()->cascadeOnDelete();
            $table->string('type');
            $table->uuid('request_id')->nullable();
            $table->integer('to_index')->nullable();
            $table->bigInteger('expected_queue_version');
            $table->boolean('acked')->default(false);
            $table->timestamps();

            $table->index(['session_id', 'acked', 'id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('host_commands');
    }
};
