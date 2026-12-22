<?php

use App\Http\Controllers\Api\GuestRequestController;
use App\Http\Controllers\Api\GuestRulesController;
use App\Http\Controllers\Api\HostCommandController;
use App\Http\Controllers\Api\HostSyncController;
use App\Http\Controllers\Api\SessionController;
use App\Http\Controllers\Api\SongRequestController;
use App\Http\Controllers\Api\YoutubeSearchController;
use Illuminate\Support\Facades\Route;

Route::post('/sessions', [SessionController::class, 'store']);
Route::get('/sessions/{joinCode}', [SessionController::class, 'show']);

Route::get('/sessions/{joinCode}/snapshot', [HostSyncController::class, 'showSnapshot']);
Route::get('/sessions/{joinCode}/library', [HostSyncController::class, 'searchLibrary']);

Route::get('/sessions/{joinCode}/youtube-search', [YoutubeSearchController::class, 'search']);

Route::post('/sessions/{joinCode}/requests', [SongRequestController::class, 'store'])
    ->middleware('throttle:guest-ask');

// G5: a guest's own requests, proven by the guest_id their phone sent.
Route::get('/sessions/{joinCode}/guests/{guestId}/requests', [GuestRequestController::class, 'mine'])
    ->middleware('throttle:guest-poll');
Route::post('/sessions/{joinCode}/requests/{requestId}/cancel', [GuestRequestController::class, 'cancel'])
    ->middleware('throttle:guest-ask');
Route::post('/sessions/{joinCode}/requests/{requestId}/control', [GuestRequestController::class, 'control'])
    ->middleware('throttle:guest-control');

// G5: a phone trades the host's 4-digit admin PIN for a 12-hour admin token.
Route::post('/sessions/{joinCode}/admin-login', [GuestRulesController::class, 'adminLogin'])
    ->middleware('throttle:10,1');

// The host token, or an admin token from the PIN: queue control only.
Route::middleware('host.token:admin')->group(function () {
    Route::post('/sessions/{joinCode}/commands', [HostCommandController::class, 'store']);
    Route::get('/sessions/{joinCode}/requests', [SongRequestController::class, 'index']);
    Route::patch('/sessions/{joinCode}/requests/{requestId}', [SongRequestController::class, 'updateStatus']);
});

// The desktop's host token only.
Route::middleware('host.token')->group(function () {
    Route::get('/sessions/{joinCode}/commands', [HostCommandController::class, 'index']);
    Route::post('/sessions/{joinCode}/commands/{commandId}/ack', [HostCommandController::class, 'ack']);
    Route::put('/sessions/{joinCode}/snapshot', [HostSyncController::class, 'putSnapshot']);
    Route::put('/sessions/{joinCode}/library', [HostSyncController::class, 'putLibrary']);
    Route::put('/sessions/{joinCode}/guest-rules', [GuestRulesController::class, 'update']);
});
