// Search through the official YouTube Data API v3 with the host's own key.
// The key stays in this computer's app storage and is sent only to Google.
import { useEffect, useState } from "react";

type Result = { videoId: string; title: string; channel: string };

// The API returns titles with HTML entities.
const decode = (text: string) =>
  new DOMParser().parseFromString(text, "text/html").documentElement
    .textContent ?? text;

async function search(query: string, key: string): Promise<Result[]> {
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    videoEmbeddable: "true",
    maxResults: "10",
    q: query,
  });
  const response = await fetch(
    `https://www.googleapis.com/youtube/v3/search?${params}`,
    { headers: { "X-goog-api-key": key } },
  );
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? response.statusText);
  return body.items.map(
    (item: {
      id: { videoId: string };
      snippet: { title: string; channelTitle: string };
    }) => ({
      videoId: item.id.videoId,
      title: decode(item.snippet.title),
      channel: decode(item.snippet.channelTitle),
    }),
  );
}

export function YouTubeSearch(props: {
  onPick: (videoId: string, title: string) => void;
}) {
  const [key, setKey] = useState(() => localStorage.getItem("youtubeKey") ?? "");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => localStorage.setItem("youtubeKey", key), [key]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !query.trim()) return;
    if (!key.trim()) {
      setStatus("ใส่ YouTube Data API key ก่อน");
      return;
    }
    setBusy(true);
    setStatus("กำลังค้นหา...");
    try {
      // Every search costs quota, so it only runs on submit.
      const found = await search(`${query.trim()} คาราโอเกะ`, key.trim());
      setResults(found);
      setStatus(found.length ? "" : "ไม่พบคลิป");
    } catch (error) {
      setStatus(`ค้นหาไม่ได้: ${error}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <details open={!key}>
        <summary>YouTube Data API key (ใส่ครั้งเดียว)</summary>
        <input
          type="password"
          aria-label="YouTube Data API key"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
      </details>
      <form onSubmit={submit}>
        <input
          placeholder="ค้นหาคาราโอเกะใน YouTube"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />{" "}
        <button type="submit" disabled={busy}>
          ค้นหา
        </button>
      </form>
      <p>{status}</p>
      <ul className="songs">
        {results.map((result) => (
          <li key={result.videoId}>
            <button
              type="button"
              onClick={() => props.onPick(result.videoId, result.title)}
            >
              + จอง
            </button>
            <span>
              {result.title} ({result.channel})
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
