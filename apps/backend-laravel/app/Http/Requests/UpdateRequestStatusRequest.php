<?php

namespace App\Http\Requests;

use App\Support\RequestStateMachine;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class UpdateRequestStatusRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'status' => ['required', 'string', Rule::in(RequestStateMachine::REQUEST_STATUSES)],
            'actor' => ['required', 'string', Rule::in(RequestStateMachine::ACTORS)],
            'expected_queue_version' => ['nullable', 'integer', 'min:0'],
        ];
    }
}
