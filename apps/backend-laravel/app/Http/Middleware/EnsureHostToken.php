<?php

namespace App\Http\Middleware;

use App\Models\AdminToken;
use App\Models\Session;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureHostToken
{
    /**
     * `host.token` accepts only the desktop's host token. `host.token:admin`
     * also accepts an unexpired admin token a phone got for the admin PIN,
     * with the admin role only (G5).
     */
    public function handle(Request $request, Closure $next, string $allow = 'host'): Response
    {
        $header = $request->header('Authorization');
        if (! is_string($header) || ! str_starts_with($header, 'Bearer ')) {
            return response()->json([
                'message' => 'Unauthenticated.',
            ], 401);
        }

        $token = trim(substr($header, 7));
        if ($token === '') {
            return response()->json([
                'message' => 'Unauthenticated.',
            ], 401);
        }

        $joinCode = $request->route('joinCode');

        if (! is_string($joinCode) || $joinCode === '') {
            return response()->json([
                'message' => 'Unauthenticated.',
            ], 401);
        }

        $session = Session::query()
            ->where('join_code', $joinCode)
            ->where('status', 'active')
            ->first();

        if ($session === null) {
            return response()->json([
                'message' => 'Unauthenticated.',
            ], 401);
        }

        $hash = hash('sha256', $token);
        $stored = $session->host_token_hash;
        if (is_string($stored) && $stored !== '' && hash_equals($stored, $hash)) {
            $request->attributes->set('roles', ['host', 'admin']);

            return $next($request);
        }

        if ($allow === 'admin'
            && AdminToken::query()
                ->where('session_id', $session->getKey())
                ->where('token_hash', $hash)
                ->where('expires_at', '>', now())
                ->exists()) {
            $request->attributes->set('roles', ['admin']);

            return $next($request);
        }

        return response()->json([
            'message' => 'Unauthenticated.',
        ], 401);
    }
}
