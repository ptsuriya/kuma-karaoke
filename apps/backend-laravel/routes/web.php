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
    // no-cache: phones must pick up a new build at once; the hashed
    // assets it points to are still cached as usual.
    return response()->file(public_path('guest/index.html'), ['Cache-Control' => 'no-cache']);
})->where('any', '.*');
