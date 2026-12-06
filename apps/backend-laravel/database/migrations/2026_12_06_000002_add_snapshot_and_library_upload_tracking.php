<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('sessions', function (Blueprint $table) {
            $table->json('snapshot')->nullable();
            $table->timestamp('snapshot_at')->nullable();
        });

        Schema::table('library_items', function (Blueprint $table) {
            $table->uuid('last_upload_id')->nullable()->index();
        });
    }

    public function down(): void
    {
        Schema::table('library_items', function (Blueprint $table) {
            $table->dropColumn('last_upload_id');
        });

        Schema::table('sessions', function (Blueprint $table) {
            $table->dropColumn(['snapshot', 'snapshot_at']);
        });
    }
};
