<?php

namespace App\Providers;

use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        // Everyone at a party shares one Wi-Fi address, so the working limit is
        // per phone; the per-address one only stops a flood of made-up phones.
        $limit = fn (int $perPhone, int $perAddress) => function (Request $request) use ($perPhone, $perAddress): array {
            $guest = $request->route('guestId') ?? $request->input('guest_id');
            $address = (string) $request->ip();

            return [
                Limit::perMinute($perPhone)->by('phone:'.(is_string($guest) ? $guest : $address)),
                Limit::perMinute($perAddress)->by('address:'.$address),
            ];
        };
        RateLimiter::for('guest-poll', $limit(60, 3000));
        RateLimiter::for('guest-ask', $limit(20, 300));
        RateLimiter::for('guest-control', $limit(60, 600));
    }
}
