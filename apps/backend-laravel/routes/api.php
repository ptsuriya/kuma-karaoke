<?php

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
    ->middleware('throttle:20,1');

Route::middleware('host.token')->group(function () {
    Route::post('/sessions/{joinCode}/commands', [HostCommandController::class, 'store']);
    Route::get('/sessions/{joinCode}/commands', [HostCommandController::class, 'index']);
    Route::post('/sessions/{joinCode}/commands/{commandId}/ack', [HostCommandController::class, 'ack']);
    Route::get('/sessions/{joinCode}/requests', [SongRequestController::class, 'index']);
    Route::patch('/sessions/{joinCode}/requests/{requestId}', [SongRequestController::class, 'updateStatus']);
    Route::put('/sessions/{joinCode}/snapshot', [HostSyncController::class, 'putSnapshot']);
    Route::put('/sessions/{joinCode}/library', [HostSyncController::class, 'putLibrary']);
});
