<?php

use Illuminate\Support\Facades\Route;

Route::get('/', function () {
    return view('welcome');
});

// T-L3: the guest SPA (apps/user-panel) is built as static files into
// public/guest/. Assets resolve directly via the webserver; this
// catch-all only covers client-side routes (e.g. /guest/admin) so a
// refresh or direct link doesn't 404 before React Router sees the path.
Route::get('/guest/{any?}', function () {
    return response()->file(public_path('guest/index.html'));
})->where('any', '.*');
