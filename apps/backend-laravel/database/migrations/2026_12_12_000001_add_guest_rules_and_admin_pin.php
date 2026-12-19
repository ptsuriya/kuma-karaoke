<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * G5: how many songs a guest may have waiting, and the host's 4-digit admin
 * PIN (hashed) that a phone exchanges for a short-lived admin token.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('sessions', function (Blueprint $table) {
            $table->unsignedSmallInteger('guest_request_limit')->default(3);
            $table->string('admin_pin_hash')->nullable();
            $table->unsignedSmallInteger('admin_pin_failures')->default(0);
            $table->timestamp('admin_pin_locked_until')->nullable();
        });

        Schema::create('admin_tokens', function (Blueprint $table) {
            $table->id();
            $table->foreignUuid('session_id')->constrained()->cascadeOnDelete();
            $table->string('token_hash', 64)->unique();
            $table->timestamp('expires_at');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('admin_tokens');
        Schema::table('sessions', function (Blueprint $table) {
            $table->dropColumn([
                'guest_request_limit',
                'admin_pin_hash',
                'admin_pin_failures',
                'admin_pin_locked_until',
            ]);
        });
    }
};
