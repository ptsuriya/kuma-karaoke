<?php

namespace App\Console\Commands;

use App\Models\YoutubeVideo;
use App\Support\SearchFold;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;

/**
 * Imports every upload of a channel into youtube_videos, so guests and the
 * host search those clips without spending API quota. A channel costs about
 * one quota unit per 50 clips (a normal search costs 100). Run again to add
 * new uploads; existing rows are updated in place.
 */
class ImportYoutubeChannel extends Command
{
    protected $signature = 'youtube:import-channel {handle* : Channel handles, e.g. gmmkaraoke} {--if-empty : Do nothing when clips were imported before}';

    protected $description = 'Import all uploads of YouTube channels into the local clip directory';

    public function handle(): int
    {
        $key = config('services.youtube.api_key');
        if (! is_string($key) || $key === '') {
            $this->error('YOUTUBE_API_KEY is not set.');

            return self::FAILURE;
        }

        if ($this->option('if-empty') && YoutubeVideo::query()->exists()) {
            $this->info('Clip directory already filled; skipping.');

            return self::SUCCESS;
        }

        foreach ($this->argument('handle') as $handle) {
            $handle = ltrim((string) $handle, '@');
            $channel = $this->api($key, 'channels', ['part' => 'snippet,contentDetails', 'forHandle' => $handle]);
            $item = $channel['items'][0] ?? null;
            if (! is_array($item)) {
                $this->error("Channel @{$handle} not found.");

                continue;
            }
            $channelId = (string) $item['id'];
            $channelTitle = (string) data_get($item, 'snippet.title', $handle);
            $uploads = (string) data_get($item, 'contentDetails.relatedPlaylists.uploads');

            $count = 0;
            $pageToken = null;
            do {
                $page = $this->api($key, 'playlistItems', array_filter([
                    'part' => 'snippet',
                    'playlistId' => $uploads,
                    'maxResults' => 50,
                    'pageToken' => $pageToken,
                ]));
                $rows = [];
                foreach ($page['items'] ?? [] as $entry) {
                    $videoId = data_get($entry, 'snippet.resourceId.videoId');
                    $title = (string) data_get($entry, 'snippet.title', '');
                    if (! is_string($videoId) || $title === '' || in_array($title, ['Private video', 'Deleted video'], true)) {
                        continue;
                    }
                    $title = mb_substr(html_entity_decode($title, ENT_QUOTES | ENT_HTML5, 'UTF-8'), 0, 255);
                    $published = data_get($entry, 'snippet.publishedAt');
                    $rows[] = [
                        'video_id' => $videoId,
                        'title' => $title,
                        'channel_title' => mb_substr($channelTitle, 0, 255),
                        'channel_id' => $channelId,
                        'search_key' => mb_substr(SearchFold::fold($title), 0, 1024),
                        'published_at' => is_string($published) ? Carbon::parse($published)->toDateTimeString() : null,
                    ];
                }
                if ($rows !== []) {
                    YoutubeVideo::upsert($rows, ['video_id'], ['title', 'channel_title', 'channel_id', 'search_key', 'published_at']);
                    $count += count($rows);
                }
                $pageToken = $page['nextPageToken'] ?? null;
                $this->output->write("\r@{$handle}: {$count} clips");
            } while (is_string($pageToken) && $pageToken !== '');

            $this->newLine();
            $this->info("@{$handle} ({$channelTitle}): {$count} clips imported.");
        }

        return self::SUCCESS;
    }

    /**
     * @param  array<string, mixed>  $query
     * @return array<string, mixed>
     */
    private function api(string $key, string $resource, array $query): array
    {
        $response = Http::acceptJson()->timeout(15)->retry(3, 1000)
            ->withHeaders(['X-goog-api-key' => $key])
            ->get("https://www.googleapis.com/youtube/v3/{$resource}", $query);
        $response->throw();

        return (array) $response->json();
    }
}
