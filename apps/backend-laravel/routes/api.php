<?php

use App\Http\Controllers\Api\SessionController;
use App\Http\Controllers\Api\SongRequestController;
use App\Http\Controllers\Api\YoutubeSearchController;
use Illuminate\Support\Facades\Route;

Route::post('/sessions', [SessionController::class, 'store']);
Route::get('/sessions/{joinCode}', [SessionController::class, 'show']);

Route::get('/sessions/{joinCode}/requests', [SongRequestController::class, 'index']);
Route::post('/sessions/{joinCode}/requests', [SongRequestController::class, 'store']);

Route::get('/sessions/{joinCode}/youtube-search', [YoutubeSearchController::class, 'search']);

Route::patch('/sessions/{joinCode}/requests/{requestId}', [SongRequestController::class, 'updateStatus'])
    ->middleware('host.token');
