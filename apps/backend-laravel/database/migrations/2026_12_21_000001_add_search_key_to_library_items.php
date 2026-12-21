<?php

use App\Support\SearchFold;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('library_items', function (Blueprint $table) {
            $table->string('search_key', 1024)->nullable();
        });

        DB::table('library_items')->orderBy('id')->chunk(1000, function ($rows): void {
            foreach ($rows as $row) {
                DB::table('library_items')->where('id', $row->id)->update([
                    'search_key' => SearchFold::libraryKey((string) $row->song_id, (string) $row->title, $row->artist),
                ]);
            }
        });
    }

    public function down(): void
    {
        Schema::table('library_items', function (Blueprint $table) {
            $table->dropColumn('search_key');
        });
    }
};
