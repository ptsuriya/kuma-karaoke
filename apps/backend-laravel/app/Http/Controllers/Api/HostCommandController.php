<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\HostCommand;
use App\Support\HostSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class HostCommandController extends Controller
{
    public function store(Request $request, string $joinCode): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);
        if ($session === null) {
            return $this->sessionNotFound();
        }

        $data = $request->validate([
            'type' => ['required', 'string', Rule::in(['skip', 'remove', 'move', 'setting'])],
            'request_id' => ['nullable', 'uuid', 'required_if:type,remove,move'],
            'to_index' => ['nullable', 'integer', 'min:0', 'required_if:type,move'],
            'expected_queue_version' => ['required', 'integer', 'min:0'],
            'payload' => ['nullable', 'array', 'required_if:type,setting'],
        ]);

        // A tablet setting: only known keys with values in range.
        $payload = null;
        if ($data['type'] === 'setting') {
            $payload = HostSettings::command($request->input('payload'));
            if ($payload === null) {
                return response()->json([
                    'error' => 'invalid_setting',
                    'message' => 'Unknown setting or value out of range.',
                ], 422);
            }
        }

        $command = HostCommand::create([
            'session_id' => $session->getKey(),
            'type' => $data['type'],
            'request_id' => $data['request_id'] ?? null,
            'to_index' => $data['to_index'] ?? null,
            'expected_queue_version' => $data['expected_queue_version'],
            'acked' => false,
            'payload' => $payload,
        ]);

        return response()->json($command, 201);
    }

    public function index(Request $request, string $joinCode): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);
        if ($session === null) {
            return $this->sessionNotFound();
        }

        $data = $request->validate([
            'after' => ['nullable', 'integer', 'min:0'],
        ]);

        $query = HostCommand::query()
            ->where('session_id', $session->getKey())
            ->where('acked', false)
            ->orderBy('id');

        if (array_key_exists('after', $data) && $data['after'] !== null) {
            $query->where('id', '>', $data['after']);
        }

        return response()->json($query->get());
    }

    public function ack(string $joinCode, string $commandId): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);
        if ($session === null) {
            return $this->sessionNotFound();
        }

        $command = HostCommand::query()
            ->where('session_id', $session->getKey())
            ->whereKey($commandId)
            ->first();

        if ($command === null) {
            return response()->json([
                'error' => 'command_not_found',
                'message' => 'No command with that id in this session.',
            ], 404);
        }

        $command->acked = true;
        $command->save();

        return response()->json($command);
    }

    private function sessionNotFound(): JsonResponse
    {
        return response()->json([
            'error' => 'session_not_found',
            'message' => 'No active session with that join code.',
        ], 404);
    }
}
