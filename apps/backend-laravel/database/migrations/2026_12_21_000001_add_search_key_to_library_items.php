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
        // A run stopped part-way may already have added the column.
        if (! Schema::hasColumn('library_items', 'search_key')) {
            Schema::table('library_items', function (Blueprint $table) {
                $table->string('search_key', 1024)->nullable();
            });
        }

        // One transaction: SQLite would otherwise sync to disk once per row,
        // which takes minutes for a 75,000-song library.
        DB::transaction(function (): void {
            DB::table('library_items')->whereNull('search_key')->orderBy('id')
                ->select(['id', 'song_id', 'title', 'artist'])
                ->chunkById(2000, function ($rows): void {
                    foreach ($rows as $row) {
                        DB::table('library_items')->where('id', $row->id)->update([
                            'search_key' => SearchFold::libraryKey((string) $row->song_id, (string) $row->title, $row->artist),
                        ]);
                    }
                });
        });
    }

    public function down(): void
    {
        Schema::table('library_items', function (Blueprint $table) {
            $table->dropColumn('search_key');
        });
    }
};
