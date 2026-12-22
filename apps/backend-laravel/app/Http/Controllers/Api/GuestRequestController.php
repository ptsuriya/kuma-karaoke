<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\HostCommand;
use App\Models\Session;
use App\Models\SongRequest;
use App\Support\GuestQueue;
use App\Support\IllegalTransitionException;
use App\Support\RequestStateMachine;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * G5: what a guest may do with their own requests. A guest proves a request
 * is theirs with the random guest_id their phone sent when asking for it.
 */
class GuestRequestController extends Controller
{
    /** Controls a guest may use while their own song is playing; `key` also while it waits. */
    public const CONTROLS = ['pause', 'resume', 'guide_off', 'guide_on', 'end', 'key'];

    /** GET /sessions/{joinCode}/guests/{guestId}/requests */
    public function mine(string $joinCode, string $guestId): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);
        if ($session === null) {
            return $this->sessionNotFound();
        }
        if (! \Illuminate\Support\Str::isUuid($guestId)) {
            return response()->json(['error' => 'invalid_guest'], 422);
        }

        $requests = SongRequest::query()
            ->where('session_id', $session->getKey())
            ->where('guest_id', $guestId)
            ->orderByDesc('requested_at')
            ->orderByDesc('id')
            ->limit(30)
            ->get(['id', 'status', 'song_id', 'media_source', 'singer_name', 'pitch_adj', 'extra', 'requested_at'])
            ->each(function (SongRequest $request): void {
                // Polled every few seconds: finished songs drop their photo avatar.
                $extra = $request->extra;
                if (is_array($extra) && ($extra['avatar']['kind'] ?? null) === 'photo'
                    && in_array($request->status, ['Completed', 'Cancelled', 'Failed'], true)) {
                    unset($extra['avatar']);
                    $request->extra = $extra;
                }
            });

        return response()->json([
            'limit' => (int) $session->guest_request_limit,
            'waiting' => GuestQueue::waitingCount($session, $guestId),
            'now_playing_request_id' => GuestQueue::nowPlayingId($session),
            'requests' => $requests,
        ]);
    }

    /** POST /sessions/{joinCode}/requests/{requestId}/cancel */
    public function cancel(Request $request, string $joinCode, string $requestId): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);
        if ($session === null) {
            return $this->sessionNotFound();
        }
        $data = $request->validate(['guest_id' => ['required', 'uuid']]);

        return DB::transaction(function () use ($session, $data, $requestId): JsonResponse {
            $locked = Session::query()->whereKey($session->getKey())->lockForUpdate()->firstOrFail();
            $songRequest = $this->ownRequest($locked, $requestId, $data['guest_id']);
            if ($songRequest === null) {
                return $this->requestNotFound();
            }

            $from = $songRequest->status;
            try {
                $songRequest->status = RequestStateMachine::applyTransition($from, 'Cancelled', 'guest');
            } catch (IllegalTransitionException $exception) {
                return response()->json([
                    'error' => 'illegal_transition',
                    'message' => 'เพลงนี้ยกเลิกไม่ได้แล้ว',
                    'from' => $from,
                ], 422);
            }
            $songRequest->save();
            $locked->increment('queue_version');

            // The host already queued it: tell the desktop to take it out.
            if ($from !== 'Pending') {
                HostCommand::create([
                    'session_id' => $locked->getKey(),
                    'type' => 'remove',
                    'request_id' => $songRequest->getKey(),
                    'to_index' => null,
                    'expected_queue_version' => (int) $locked->queue_version,
                    'acked' => false,
                ]);
            }

            return response()->json($songRequest);
        });
    }

    /** POST /sessions/{joinCode}/requests/{requestId}/control, while that song plays (`key`: from the moment it is asked for). */
    public function control(Request $request, string $joinCode, string $requestId): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);
        if ($session === null) {
            return $this->sessionNotFound();
        }
        $data = $request->validate([
            'guest_id' => ['required', 'uuid'],
            'action' => ['required', 'string', Rule::in(self::CONTROLS)],
            'value' => ['required_if:action,key', 'integer', 'between:-6,6'],
        ]);

        $songRequest = $this->ownRequest($session, $requestId, $data['guest_id']);
        if ($songRequest === null) {
            return $this->requestNotFound();
        }

        $isKey = $data['action'] === 'key';
        $waiting = in_array($songRequest->status, GuestQueue::WAITING, true);
        if (GuestQueue::nowPlayingId($session) !== $songRequest->getKey() && ! ($isKey && $waiting)) {
            return response()->json([
                'error' => 'not_playing',
                'message' => 'ควบคุมได้เฉพาะตอนเพลงของคุณกำลังเล่น',
            ], 409);
        }

        if ($isKey) {
            // Kept with the request too, for a host that has not picked it up yet.
            $songRequest->pitch_adj = (int) $data['value'];
            $songRequest->save();
        }

        $command = HostCommand::create([
            'session_id' => $session->getKey(),
            'type' => 'guest_'.$data['action'],
            'payload' => $isKey ? ['value' => (int) $data['value']] : null,
            'request_id' => $songRequest->getKey(),
            'to_index' => null,
            'expected_queue_version' => (int) $session->queue_version,
            'acked' => false,
        ]);

        return response()->json(['id' => $command->getKey(), 'type' => $command->type], 202);
    }

    private function ownRequest(Session $session, string $requestId, string $guestId): ?SongRequest
    {
        if (! \Illuminate\Support\Str::isUuid($requestId)) {
            return null;
        }

        return SongRequest::query()
            ->where('session_id', $session->getKey())
            ->whereKey($requestId)
            ->where('guest_id', $guestId)
            ->first();
    }

    private function requestNotFound(): JsonResponse
    {
        return response()->json([
            'error' => 'request_not_found',
            'message' => 'ไม่พบเพลงที่คุณขอ',
        ], 404);
    }

    private function sessionNotFound(): JsonResponse
    {
        return response()->json([
            'error' => 'session_not_found',
            'message' => 'No active session with that join code.',
        ], 404);
    }
}
