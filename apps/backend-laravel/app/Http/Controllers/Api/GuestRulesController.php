<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AdminToken;
use App\Models\Session;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

/** G5: the host's guest request limit and the admin PIN for phones. */
class GuestRulesController extends Controller
{
    public const MAX_PIN_FAILURES = 5;

    public const LOCK_MINUTES = 5;

    public const TOKEN_HOURS = 12;

    /** PUT /sessions/{joinCode}/guest-rules (host token only). */
    public function update(Request $request, string $joinCode): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);
        if ($session === null) {
            return $this->sessionNotFound();
        }

        $data = $request->validate([
            'request_limit' => ['sometimes', 'integer', 'between:1,20'],
            'admin_pin' => ['sometimes', 'nullable', 'string', 'regex:/^\d{4,8}$/'],
        ]);

        if (array_key_exists('request_limit', $data)) {
            $session->guest_request_limit = (int) $data['request_limit'];
        }

        if (array_key_exists('admin_pin', $data)) {
            $session->admin_pin_hash = $data['admin_pin'] === null ? null : Hash::make($data['admin_pin']);
            $session->admin_pin_failures = 0;
            $session->admin_pin_locked_until = null;
            // A new or removed PIN signs every phone out.
            AdminToken::query()->where('session_id', $session->getKey())->delete();
        }

        $session->save();

        return response()->json([
            'request_limit' => (int) $session->guest_request_limit,
            'admin_pin_set' => $session->admin_pin_hash !== null,
        ]);
    }

    /** POST /sessions/{joinCode}/admin-login: trades the PIN for an admin token. */
    public function adminLogin(Request $request, string $joinCode): JsonResponse
    {
        $session = $this->findActiveSession($joinCode);
        if ($session === null) {
            return $this->sessionNotFound();
        }

        $data = $request->validate([
            'pin' => ['required', 'string', 'regex:/^\d{4,8}$/'],
        ]);

        return DB::transaction(function () use ($session, $data): JsonResponse {
            $locked = Session::query()->whereKey($session->getKey())->lockForUpdate()->firstOrFail();

            if ($locked->admin_pin_hash === null) {
                return response()->json([
                    'error' => 'pin_not_set',
                    'message' => 'ยังไม่ได้ตั้ง PIN ผู้ดูแลในแอปโฮสต์',
                ], 404);
            }

            $until = $locked->admin_pin_locked_until;
            if ($until !== null && $until->isFuture()) {
                $seconds = (int) ceil(now()->diffInSeconds($until, true));

                return response()->json([
                    'error' => 'pin_locked',
                    'message' => 'ใส่ PIN ผิดหลายครั้ง ลองใหม่ในอีก '.max(1, (int) ceil($seconds / 60)).' นาที',
                    'retry_after' => $seconds,
                ], 423);
            }

            if (! Hash::check($data['pin'], $locked->admin_pin_hash)) {
                $failures = (int) $locked->admin_pin_failures + 1;
                if ($failures >= self::MAX_PIN_FAILURES) {
                    $locked->admin_pin_failures = 0;
                    $locked->admin_pin_locked_until = now()->addMinutes(self::LOCK_MINUTES);
                    $locked->save();

                    return response()->json([
                        'error' => 'pin_locked',
                        'message' => 'ใส่ PIN ผิดหลายครั้ง ลองใหม่ในอีก '.self::LOCK_MINUTES.' นาที',
                        'retry_after' => self::LOCK_MINUTES * 60,
                    ], 423);
                }
                $locked->admin_pin_failures = $failures;
                $locked->save();

                return response()->json([
                    'error' => 'wrong_pin',
                    'message' => 'PIN ไม่ถูกต้อง',
                    'attempts_left' => self::MAX_PIN_FAILURES - $failures,
                ], 401);
            }

            $locked->admin_pin_failures = 0;
            $locked->admin_pin_locked_until = null;
            $locked->save();

            AdminToken::query()
                ->where('session_id', $locked->getKey())
                ->where('expires_at', '<=', now())
                ->delete();

            $token = Str::random(48);
            $expires = now()->addHours(self::TOKEN_HOURS);
            AdminToken::create([
                'session_id' => $locked->getKey(),
                'token_hash' => hash('sha256', $token),
                'expires_at' => $expires,
            ]);

            return response()->json([
                'token' => $token,
                'expires_at' => $expires->toISOString(),
            ]);
        });
    }

    private function sessionNotFound(): JsonResponse
    {
        return response()->json([
            'error' => 'session_not_found',
            'message' => 'No active session with that join code.',
        ], 404);
    }
}
