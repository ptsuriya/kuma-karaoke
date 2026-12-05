<?php

namespace App\Support;

use RuntimeException;

class IllegalTransitionException extends RuntimeException
{
    public function __construct(
        public readonly string $from,
        public readonly string $to,
        public readonly string $actor,
        public readonly string $reason,
    ) {
        parent::__construct("Illegal transition {$from} -> {$to} by {$actor}: {$reason}");
    }
}
