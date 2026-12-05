<?php

namespace App\Support;

/**
 * PHP port of packages/protocol/src/state-machine.ts.
 *
 * Keep this in lockstep with the TypeScript source so the LAN backend and the
 * shared protocol agree on legal transitions and actor authority.
 */
final class RequestStateMachine
{
    /** @var list<string> */
    public const REQUEST_STATUSES = [
        'Pending',
        'Accepted',
        'Queued',
        'Preparing',
        'Ready',
        'Playing',
        'Completed',
        'Cancelled',
        'Failed',
    ];

    /** @var list<string> */
    public const ACTORS = ['remote', 'host', 'guest', 'admin'];

    /**
     * Legal (from -> to) request-status transitions.
     *
     * @var array<string, list<string>>
     */
    public const TRANSITION_TABLE = [
        'Pending' => ['Accepted', 'Cancelled'],
        'Accepted' => ['Queued', 'Cancelled'],
        'Queued' => ['Preparing', 'Cancelled'],
        'Preparing' => ['Ready', 'Cancelled', 'Failed'],
        'Ready' => ['Playing', 'Cancelled', 'Failed'],
        'Playing' => ['Completed', 'Failed'],
        'Completed' => [],
        'Cancelled' => [],
        'Failed' => [],
    ];

    /**
     * Actors that may attempt a given transition.
     *
     * @return list<string>
     */
    public static function allowedActors(string $from, string $to): array
    {
        return match ($to) {
            'Accepted', 'Queued' => ['remote', 'admin'],
            'Cancelled' => in_array($from, ['Pending', 'Accepted', 'Queued'], true)
                ? ['remote', 'admin', 'guest']
                : ['remote', 'admin'],
            'Preparing', 'Ready', 'Playing', 'Completed', 'Failed' => ['host'],
            default => [],
        };
    }

    public static function isLegalPair(string $from, string $to): bool
    {
        return in_array($to, self::TRANSITION_TABLE[$from] ?? [], true);
    }

    public static function canTransition(string $from, string $to, string $actor): bool
    {
        return self::isLegalPair($from, $to)
            && in_array($actor, self::allowedActors($from, $to), true);
    }

    /**
     * Returns $to when the transition is legal, otherwise throws.
     *
     * @throws IllegalTransitionException
     */
    public static function applyTransition(string $from, string $to, string $actor): string
    {
        if (! self::isLegalPair($from, $to)) {
            throw new IllegalTransitionException($from, $to, $actor, 'illegal-pair');
        }

        if (! in_array($actor, self::allowedActors($from, $to), true)) {
            throw new IllegalTransitionException($from, $to, $actor, 'forbidden-actor');
        }

        return $to;
    }
}
