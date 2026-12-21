<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\SubmitSongRequestRequest;
use App\Http\Requests\UpdateRequestStatusRequest;
use App\Models\Guest;
use App\Models\Session;
use App\Models\SongRequest;
use App\Support\GuestQueue;
use App\Support\IllegalTransitionException;
use App\Support\RequestStateMachine;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

class SongRequestController extends Controller
{
    public function index(string $joinCode): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);

        if ($session === null) {
            return $this->sessionNotFound();
        }

        $status = request()->query('status');
        $query = $session->songRequests()->orderBy('requested_at')->orderBy('id');
        if (is_string($status) && $status !== '') {
            $query->where('status', $status);
        }

        return response()->json($query->get());
    }

    public function store(SubmitSongRequestRequest $request, string $joinCode): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);

        if ($session === null) {
            return $this->sessionNotFound();
        }

        $data = $request->validated();
        // validated() keeps only keys that have rules, and extra.avatar has
        // some: take the rest of extra (title, artist, video_id) as sent and
        // the avatar as validated (kind/id/data only).
        $extra = $request->input('extra');
        if (is_array($extra)) {
            unset($extra['avatar']);
            if (is_array($data['extra']['avatar'] ?? null)) {
                $extra['avatar'] = $data['extra']['avatar'];
            }
            $data['extra'] = $extra;
        }

        [$songRequest, $currentQueueVersion, $created] = DB::transaction(
            function () use ($session, $data): array {
                $lockedSession = Session::query()
                    ->whereKey($session->getKey())
                    ->lockForUpdate()
                    ->firstOrFail();

                $existing = SongRequest::query()
                    ->where('session_id', $lockedSession->getKey())
                    ->where('idempotency_key', $data['idempotency_key'])
                    ->first();

                if ($existing !== null) {
                    return [$existing, $lockedSession->queue_version, false];
                }

                // G5: a guest may only have so many songs waiting.
                $guestId = $data['guest_id'] ?? null;
                if ($guestId !== null
                    && GuestQueue::waitingCount($lockedSession, $guestId) >= (int) $lockedSession->guest_request_limit) {
                    return [null, $lockedSession->queue_version, false];
                }

                // The phone makes up its own guest id; the first request
                // registers it (song_requests.guest_id references guests).
                if ($guestId !== null && ! Guest::query()->whereKey($guestId)->exists()) {
                    $guest = new Guest([
                        'session_id' => $lockedSession->getKey(),
                        'display_name' => $data['singer_name'],
                    ]);
                    $guest->id = $guestId;
                    $guest->save();
                }

                $songRequest = SongRequest::create([
                    'session_id' => $lockedSession->getKey(),
                    'guest_id' => $data['guest_id'] ?? null,
                    'singer_name' => $data['singer_name'],
                    'song_id' => $data['song_id'],
                    'media_source' => $data['media_source'],
                    'pitch_adj' => $data['pitch_adj'],
                    'tempo_adj' => $data['tempo_adj'] ?? 1.0,
                    'status' => 'Pending',
                    'idempotency_key' => $data['idempotency_key'],
                    'source' => 'lan',
                    'requested_at' => now(),
                    'extra' => $data['extra'] ?? null,
                ]);

                $lockedSession->increment('queue_version');

                return [$songRequest, $lockedSession->refresh()->queue_version, true];
            }
        );

        if ($songRequest === null) {
            $limit = (int) $session->refresh()->guest_request_limit;

            return response()->json([
                'error' => 'guest_limit',
                'message' => "คุณขอเพลงค้างไว้ครบ {$limit} เพลงแล้ว รอให้เพลงของคุณได้ร้องก่อนนะ",
                'limit' => $limit,
            ], 429);
        }

        return response()->json(
            $songRequest->toArray() + ['queue_version' => $currentQueueVersion],
            $created ? 201 : 200
        );
    }

    public function updateStatus(
        UpdateRequestStatusRequest $request,
        string $joinCode,
        string $requestId,
    ): JsonResponse {
        $session = $this->findActiveSession($joinCode);

        if ($session === null) {
            return $this->sessionNotFound();
        }

        $songRequest = $session->songRequests()
            ->whereKey($requestId)
            ->first();

        if ($songRequest === null) {
            return response()->json([
                'error' => 'request_not_found',
                'message' => 'No request with that id in this session.',
            ], 404);
        }

        $data = $request->validated();

        if (isset($data['expected_queue_version'])
            && (int) $data['expected_queue_version'] !== (int) $session->queue_version) {
            return response()->json([
                'error' => 'stale_command',
                'message' => 'expected_queue_version does not match the session queue_version.',
                'expected_queue_version' => (int) $data['expected_queue_version'],
                'current_queue_version' => (int) $session->queue_version,
            ], 409);
        }

        $roles = $request->attributes->get('roles');
        if (! is_array($roles) || $roles === []) {
            return response()->json([
                'message' => 'Unauthenticated.',
            ], 401);
        }

        // Try each role from verified token until one allows the transition.
        $newStatus = null;
        $lastException = null;
        foreach ($roles as $role) {
            if (! is_string($role)) {
                continue;
            }
            try {
                $newStatus = RequestStateMachine::applyTransition(
                    $songRequest->status,
                    $data['status'],
                    $role,
                );
                $lastException = null;
                break;
            } catch (IllegalTransitionException $exception) {
                $lastException = $exception;
            }
        }

        if ($lastException !== null) {
            return response()->json([
                'error' => 'illegal_transition',
                'message' => $lastException->getMessage(),
                'from' => $lastException->from,
                'to' => $lastException->to,
                'actor' => $lastException->actor,
                'reason' => $lastException->reason,
            ], 422);
        }

        $songRequest->status = $newStatus ?? $songRequest->status;
        $songRequest->save();

        return response()->json($songRequest);
    }

    private function sessionNotFound(): JsonResponse
    {
        return response()->json([
            'error' => 'session_not_found',
            'message' => 'No active session with that join code.',
        ], 404);
    }
}
