<?php

namespace Tests\Feature;

use Tests\TestCase;

class GuestSpaTest extends TestCase
{
    public function test_guest_root_serves_the_spa_index(): void
    {
        $this->get('/guest')->assertOk();
    }

    public function test_an_unknown_client_side_route_still_serves_the_spa_index(): void
    {
        $this->get('/guest/admin/anything')->assertOk();
    }
}
