<?php

namespace App\Console\Commands;

use App\Models\Session;
use Illuminate\Console\Command;

/** Closes rooms by join code (e.g. test rooms), so their links stop working. */
class CloseSessions extends Command
{
    protected $signature = 'sessions:close {code* : Join codes to close}';

    protected $description = 'Close guest rooms by join code';

    public function handle(): int
    {
        $codes = array_map('strtoupper', (array) $this->argument('code'));
        $closed = Session::query()->whereIn('join_code', $codes)->where('status', 'active')->update(['status' => 'closed']);
        $this->info("Closed {$closed} room(s).");

        return self::SUCCESS;
    }
}
