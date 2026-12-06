<?php

namespace App\Http\Middleware;

use App\Models\Session;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureHostToken
{
    public function handle(Request $request, Closure $next): Response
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

        $stored = $session->host_token_hash;
        if (! is_string($stored) || $stored === '') {
            return response()->json([
                'message' => 'Unauthenticated.',
            ], 401);
        }

        $hash = hash('sha256', $token);
        if (! hash_equals($stored, $hash)) {
            return response()->json([
                'message' => 'Unauthenticated.',
            ], 401);
        }

        $request->attributes->set('roles', ['host', 'admin']);

        return $next($request);
    }
}
