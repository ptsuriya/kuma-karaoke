<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class SubmitSongRequestRequest extends FormRequest
{
    /** @var list<string> */
    public const MEDIA_SOURCES = ['midi', 'local_audio', 'local_video', 'youtube'];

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
            'singer_name' => ['required', 'string', 'min:1', 'max:255'],
            'song_id' => ['required', 'string', 'min:1', 'max:255'],
            'media_source' => ['required', 'string', Rule::in(self::MEDIA_SOURCES)],
            'pitch_adj' => ['required', 'integer', 'between:-12,12'],
            'tempo_adj' => ['required', 'numeric', 'between:0.5,2'],
            'idempotency_key' => ['required', 'string', 'min:1', 'max:255'],
            'guest_id' => ['nullable', 'uuid'],
            'extra' => ['nullable', 'array'],
        ];
    }
}
