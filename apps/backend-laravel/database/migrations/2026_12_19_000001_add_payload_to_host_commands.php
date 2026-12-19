<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Tablet settings: a `setting` command carries {key, value}. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('host_commands', function (Blueprint $table) {
            $table->json('payload')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('host_commands', function (Blueprint $table) {
            $table->dropColumn('payload');
        });
    }
};
