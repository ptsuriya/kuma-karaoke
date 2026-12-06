import { memo, useDeferredValue, useEffect, useMemo, useState } from "react";
import type { QueueItem, SongEntry } from "../useQueue";
import { youtubeId } from "../youtube";

type YtResult = { videoId: string; title: string; channel: string };
type YtCache = { at: number; results: YtResult[] };

const ytCache = new Map<string, YtCache>();
const YT_TTL_MS = 10 * 60 * 1000;

const normalize = (text: string) => text.toLowerCase().trim().replace(/[\s._-]+/g, "");

// The API returns titles with HTML entities.
const decode = (text: string) =>
  new DOMParser().parseFromString(text, "text/html").documentElement
    .textContent ?? text;

async function searchYouTube(query: string, key: string): Promise<YtResult[]> {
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

type SongSearchProps = {
  tab: "songs" | "settings";
  songs: SongEntry[];
  filter: string;
  setFilter: (value: string) => void;
  busy: boolean;
  onPlay: (song: SongEntry) => void;
  onReserve: (item: QueueItem) => void;
};

// App re-renders every 40ms while a song plays (for the lyric clock), which
// would otherwise re-render and re-reconcile this list on every tick even
// though none of what it actually shows changed. onPlay/onReserve are
// excluded from the comparison: App passes them as fresh inline closures on
// every render, but they always close over current state, so skipping a
// re-render here never leaves them stale.
export const SongSearch = memo(SongSearchImpl, (prev, next) =>
  prev.tab === next.tab &&
  prev.songs === next.songs &&
  prev.filter === next.filter &&
  prev.busy === next.busy,
);

function SongSearchImpl(props: SongSearchProps) {
  const { tab, songs, filter, setFilter, busy, onPlay, onReserve } = props;
  const deferred = useDeferredValue(filter);
  // Karaoke filenames use ".", "_", "-" and extra spaces as arbitrary
  // fillers ("ไม่รักไม่ต้อง" vs "ไม่รัก....ไม่ต้อง", "นิวจิ๋ว" vs
  // "นิว_จิ๋ว" are the same song/artist) - strip them from both sides
  // before matching so these don't look like different results.
  const needle = normalize(deferred);
  // A real-world, multi-year NCN library has a share of songs whose .mid/
  // .lyr/.cur don't actually parse together (missing or mismatched
  // companion files). Hide them from search instead of letting the user
  // discover it by pressing play and getting an error.
  const playableSongs = useMemo(() => songs.filter((song) => song.playable), [songs]);
  // Computed once per catalog load, not per keystroke, since the raw
  // 71,400-song catalog is too large to normalize on every render.
  const searchKeys = useMemo(
    () => playableSongs.map((song) => normalize(`${song.id} ${song.title} ${song.artist}`)),
    [playableSongs],
  );
  const shown = useMemo(() => {
    if (!needle) return playableSongs.slice(0, 200);
    const out: SongEntry[] = [];
    for (let i = 0; i < playableSongs.length; i++) {
      if (searchKeys[i].includes(needle)) {
        out.push(playableSongs[i]);
        if (out.length >= 200) break;
      }
    }
    return out;
  }, [playableSongs, searchKeys, needle]);
  const hiddenCount = songs.length - playableSongs.length;
  // Matched but unplayable: offer a one-click YouTube search for exactly
  // this song, instead of pre-fetching one for every broken song (that
  // would need ~100 YouTube Data API quota units each - 33k broken songs
  // would blow a day's free quota in well under 1% of them).
  const brokenMatches = useMemo(() => {
    if (!needle) return [];
    const out: SongEntry[] = [];
    for (const song of songs) {
      if (song.playable) continue;
      if (normalize(`${song.id} ${song.title} ${song.artist}`).includes(needle)) {
        out.push(song);
        if (out.length >= 5) break;
      }
    }
    return out;
  }, [songs, needle]);

  const [ytKey, setYtKey] = useState(() => localStorage.getItem("youtubeKey") ?? "");
  const [ytResults, setYtResults] = useState<YtResult[]>([]);
  const [ytStatus, setYtStatus] = useState("");
  const [ytBusy, setYtBusy] = useState(false);
  const [ytQuery, setYtQuery] = useState("");
  const [link, setLink] = useState("");
  const [linkTitle, setLinkTitle] = useState("");
  useEffect(() => localStorage.setItem("youtubeKey", ytKey), [ytKey]);

  async function runYouTubeSearch(queryOverride?: string) {
    const query = (queryOverride ?? filter).trim();
    if (ytBusy || query.length < 2) return;
    if (!ytKey.trim()) {
      setYtStatus("ใส่ YouTube Data API key ก่อน");
      return;
    }
    const cached = ytCache.get(query);
    if (cached && Date.now() - cached.at < YT_TTL_MS) {
      setYtResults(cached.results);
      setYtQuery(query);
      setYtStatus(cached.results.length ? "" : "ไม่พบคลิป");
      return;
    }
    setYtBusy(true);
    setYtStatus("กำลังค้นหา...");
    try {
      // Every search costs quota, so it only runs on submit/button.
      const found = await searchYouTube(`${query} คาราโอเกะ`, ytKey.trim());
      ytCache.set(query, { at: Date.now(), results: found });
      setYtResults(found);
      setYtQuery(query);
      setYtStatus(found.length ? "" : "ไม่พบคลิป");
    } catch (error) {
      setYtStatus(`ค้นหาไม่ได้: ${error}`);
    } finally {
      setYtBusy(false);
    }
  }

  function reserveLink() {
    const videoId = youtubeId(link);
    if (!videoId) {
      setYtStatus("ลิงก์ YouTube ไม่ถูกต้อง");
      return;
    }
    onReserve({ kind: "youtube", videoId, title: linkTitle.trim() || videoId });
    setLink("");
    setLinkTitle("");
    setYtStatus(`จองแล้ว: ${linkTitle.trim() || videoId}`);
  }

  return (
    <section className="panel" hidden={tab !== "songs"}>
      <form
        className="search-row"
        onSubmit={(e) => {
          e.preventDefault();
          void runYouTubeSearch();
        }}
      >
        <input
          className="search"
          placeholder="ค้นหาชื่อเพลง นักร้อง หรือรหัส"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button type="submit" disabled={ytBusy || filter.trim().length < 2}>
          ค้นหาใน YouTube ด้วย
        </button>
      </form>

      <h3>เพลงในเครื่อง</h3>
      {hiddenCount > 0 && (
        <p className="hint">ซ่อนเพลงที่เล่นไม่ได้ {hiddenCount} เพลง</p>
      )}
      <ul className="songs">
        {shown.map((song) => (
          <li key={`${song.folder}/${song.id}`}>
            <span className="badge midi">MIDI</span>
            <span>
              <strong>{song.title}</strong>
              <small>
                {song.artist} · {song.id}
              </small>
            </span>
            <button
              type="button"
              disabled={busy}
              aria-label={`เล่น ${song.title}`}
              onClick={() => onPlay(song)}
            >
              ▶
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => onReserve({ kind: "midi", pitch: 0, ...song })}
            >
              จอง
            </button>
          </li>
        ))}
      </ul>

      {brokenMatches.length > 0 && (
        <>
          <h3>เพลงนี้เล่นในเครื่องไม่ได้</h3>
          <ul className="songs">
            {brokenMatches.map((song) => (
              <li key={`broken/${song.folder}/${song.id}`}>
                <span className="badge midi">MIDI</span>
                <span>
                  <strong>{song.title}</strong>
                  <small>
                    {song.artist} · {song.id}
                  </small>
                </span>
                <button
                  type="button"
                  disabled={ytBusy}
                  onClick={() => {
                    const query = `${song.title} ${song.artist}`.trim();
                    setFilter(query);
                    void runYouTubeSearch(query);
                  }}
                >
                  ค้นหาใน YouTube แทน
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3>YouTube{ytQuery ? `: ${ytQuery}` : ""}</h3>
      <details>
        <summary>YouTube Data API key (ใส่ครั้งเดียว)</summary>
        <input
          type="password"
          aria-label="YouTube Data API key"
          value={ytKey}
          onChange={(e) => setYtKey(e.target.value)}
        />
      </details>
      <p className="hint">{ytStatus || "กด Enter หรือปุ่มด้านบนเพื่อค้นหา YouTube"}</p>
      <ul className="songs">
        {ytResults.map((result) => (
          <li key={result.videoId}>
            <span className="badge yt">YouTube</span>
            <span>
              <strong>{result.title}</strong>
              <small>{result.channel}</small>
            </span>
            <button
              type="button"
              className="primary"
              onClick={() => onReserve({ kind: "youtube", videoId: result.videoId, title: result.title })}
            >
              จอง
            </button>
          </li>
        ))}
      </ul>

      <h3>หรือวางลิงก์</h3>
      <div className="link-row">
        <input
          placeholder="วางลิงก์ YouTube"
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
        <input
          placeholder="ชื่อเพลง (ไม่ใส่ก็ได้)"
          value={linkTitle}
          onChange={(e) => setLinkTitle(e.target.value)}
        />
        <button type="button" onClick={reserveLink}>
          + จองคลิปนี้
        </button>
      </div>
    </section>
  );
}
