<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\CreateSessionRequest;
use App\Models\Session;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;

class SessionController extends Controller
{
    private const JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

    private const JOIN_CODE_LENGTH = 6;

    public function store(CreateSessionRequest $request): JsonResponse
    {
        $hostToken = Str::random(48);

        $session = Session::create([
            'join_code' => $this->uniqueJoinCode(),
            'host_device_id' => $request->validated('host_device_id'),
            'queue_version' => 0,
            'status' => 'active',
            'host_token_hash' => hash('sha256', $hostToken),
        ]);

        return response()->json(array_merge($session->toArray(), [
            'host_token' => $hostToken,
        ]), 201);
    }

    public function show(string $joinCode): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);

        if ($session === null) {
            return response()->json([
                'error' => 'session_not_found',
                'message' => 'No active session with that join code.',
            ], 404);
        }

        return response()->json($session);
    }

    private function uniqueJoinCode(): string
    {
        $max = strlen(self::JOIN_CODE_ALPHABET) - 1;

        do {
            $code = '';
            for ($i = 0; $i < self::JOIN_CODE_LENGTH; $i++) {
                $code .= self::JOIN_CODE_ALPHABET[random_int(0, $max)];
            }
        } while (Session::query()->where('join_code', $code)->exists());

        return $code;
    }
}
