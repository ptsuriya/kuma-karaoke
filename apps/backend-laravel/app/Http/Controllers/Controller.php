<?php

namespace App\Http\Controllers;

use App\Models\Session;

abstract class Controller
{
    protected function findActiveSession(string $joinCode): ?Session
    {
        return Session::query()
            ->where('join_code', $joinCode)
            ->where('status', 'active')
            ->first();
    }
}
