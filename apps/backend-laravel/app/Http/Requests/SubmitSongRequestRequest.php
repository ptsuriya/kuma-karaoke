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
            // The guest app does not offer speed; missing means 1.0.
            'tempo_adj' => ['sometimes', 'numeric', 'between:0.5,2'],
            'idempotency_key' => ['required', 'string', 'min:1', 'max:255'],
            'guest_id' => ['nullable', 'uuid'],
            'extra' => ['nullable', 'array'],
            // Singer avatar for the "next singer" screen (see user-panel/src/avatars.ts).
            'extra.avatar' => ['nullable', 'array'],
            'extra.avatar.kind' => ['required_with:extra.avatar', 'string', Rule::in(['preset', 'photo', 'mystery', 'character'])],
            // A built character: part names only (user-panel/src/character.ts); the apps ignore unknown ones.
            'extra.avatar.look' => ['required_if:extra.avatar.kind,character', 'nullable', 'array', 'max:20'],
            'extra.avatar.look.*' => ['string', 'max:12', 'regex:/^[a-z0-9]+$/'],
            'extra.avatar.id' => ['required_if:extra.avatar.kind,preset', 'nullable', 'string', 'max:32', 'regex:/^[a-z]+$/'],
            'extra.avatar.data' => [
                'required_if:extra.avatar.kind,photo',
                'nullable',
                'string',
                'max:60000',
                'regex:/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+\/=]+$/',
            ],
        ];
    }

    public function withValidator($validator): void
    {
        $validator->after(function ($validator): void {
            $mediaSource = $this->input('media_source');
            $pitchAdj = $this->input('pitch_adj');
            $songId = $this->input('song_id');

            if ($mediaSource === 'youtube') {
                // The host's KUMA Key extension shifts clips by up to six steps.
                $pitch = is_bool($pitchAdj) ? false : filter_var($pitchAdj, FILTER_VALIDATE_INT);
                if ($pitch === false || abs($pitch) > 6) {
                    $validator->errors()->add('pitch_adj', 'pitch_adj must be a whole number from -6 to 6 when media_source is youtube.');
                }

                if (! is_string($songId) || ! preg_match('/^[\w-]{11}$/', $songId)) {
                    $validator->errors()->add('song_id', 'song_id must be a YouTube video id (11 chars).');
                }
            }
        });
    }
}
