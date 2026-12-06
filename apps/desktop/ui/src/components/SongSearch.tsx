import {
  memo,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { QueueItem, SongEntry } from "../useQueue";
import { youtubeId } from "../youtube";

type YtResult = { videoId: string; title: string; channel: string };
type YtCache = { at: number; results: YtResult[] };
type YtState = "idle" | "pending" | "results" | "empty" | "error" | "quota" | "nokey" | "link";
type YtError = Error & { reason?: string; status?: number };

const ytCache = new Map<string, YtCache>();
const YT_TTL_MS = 10 * 60 * 1000;
const HOST_SEARCH_SOFT_LIMIT = 15;
const QUOTA_BLOCK_KEY = "ytQuotaBlockedDate";

const normalize = (text: string) => text.toLowerCase().trim().replace(/[\s._-]+/g, "");

// The API returns titles with HTML entities.
const decode = (text: string) =>
  new DOMParser().parseFromString(text, "text/html").documentElement
    .textContent ?? text;

function pacificDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function searchCount() {
  const value = Number.parseInt(localStorage.getItem(`ytSearches:${pacificDate()}`) ?? "0", 10);
  return Number.isFinite(value) ? value : 0;
}

function incrementSearchCount() {
  const next = searchCount() + 1;
  localStorage.setItem(`ytSearches:${pacificDate()}`, String(next));
  return next;
}

function isQuotaBlocked() {
  const date = localStorage.getItem(QUOTA_BLOCK_KEY);
  if (date === pacificDate()) return true;
  if (date) localStorage.removeItem(QUOTA_BLOCK_KEY);
  return false;
}

function markQuotaBlocked() {
  localStorage.setItem(QUOTA_BLOCK_KEY, pacificDate());
}

function isQuotaError(body: unknown, status: number) {
  const reason =
    typeof body === "object" && body !== null && "error" in body
      ? (body.error as { errors?: Array<{ reason?: string }> } | undefined)
          ?.errors?.[0]?.reason
      : undefined;
  return status === 403 && (reason === "quotaExceeded" || reason === "dailyLimitExceeded");
}

async function searchYouTube(query: string, key: string): Promise<YtResult[]> {
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    videoEmbeddable: "true",
    maxResults: "10",
    q: `${query} คาราโอเกะ`,
  });
  const response = await fetch(
    `https://www.googleapis.com/youtube/v3/search?${params}`,
    { headers: { "X-goog-api-key": key } },
  );
  const body: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const errorBody = body as {
      error?: { message?: string; errors?: Array<{ reason?: string }> };
    };
    const error = new Error(errorBody.error?.message ?? response.statusText) as YtError;
    error.reason = errorBody.error?.errors?.[0]?.reason;
    error.status = response.status;
    throw error;
  }
  const items = (body as {
    items?: Array<{
      id: { videoId: string };
      snippet: { title: string; channelTitle: string };
    }>;
  }).items ?? [];
  return items.map((item) => ({
    videoId: item.id.videoId,
    title: decode(item.snippet.title),
    channel: decode(item.snippet.channelTitle),
  }));
}

type SongSearchProps = {
  tab: "songs" | "settings";
  songs: SongEntry[];
  filter: string;
  setFilter: (value: string) => void;
  ytKey: string;
  busy: boolean;
  isPlaying: boolean;
  onPlay: (song: SongEntry) => void;
  onReserve: (item: QueueItem) => void;
  onOpenSettings: () => void;
};

type SongRowProps = {
  kind: "midi" | "youtube";
  title: string;
  subtitle: string;
  onReserve: () => void;
  onPlay?: () => void;
  playDisabled?: boolean;
};

function SongRow({ kind, title, subtitle, onReserve, onPlay, playDisabled }: SongRowProps) {
  const [reserved, setReserved] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function reserve() {
    onReserve();
    setReserved(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setReserved(false), 1500);
  }

  return (
    <li className={`song-row ${kind === "midi" ? "song-row-midi" : "song-row-youtube"}`}>
      <span className={`badge ${kind === "midi" ? "midi" : "yt"}`}>
        {kind === "midi" ? "MIDI" : "YouTube"}
      </span>
      <span className="song-main">
        <strong title={title}>{title}</strong>
        <small>{subtitle}</small>
      </span>
      {onPlay && (
        <button
          type="button"
          className="play-now"
          disabled={playDisabled}
          aria-label={`เล่นทันที ${title}`}
          title="เล่นทันที"
          onClick={onPlay}
        >
          ▶
        </button>
      )}
      <button type="button" className={`primary ${reserved ? "reserved" : ""}`} onClick={reserve}>
        {reserved ? "✓ จองแล้ว" : "จอง"}
      </button>
      {reserved && <span className="sr-only" aria-live="polite">จองแล้ว: {title}</span>}
    </li>
  );
}

function SearchField(props: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onClear: () => void;
  fieldRef: React.RefObject<HTMLInputElement | null>;
}) {
  const { value, onChange, onSubmit, onClear, fieldRef } = props;

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Escape") return;
    if (value) {
      event.stopPropagation();
      onClear();
    } else {
      fieldRef.current?.blur();
    }
  }

  return (
    <form
      className="search-field"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <span className="search-glyph" aria-hidden="true">🔍</span>
      <input
        ref={fieldRef}
        className="search"
        type="search"
        enterKeyHint="search"
        aria-label="ค้นหาเพลง"
        placeholder="พิมพ์ชื่อเพลง นักร้อง รหัส หรือวางลิงก์ YouTube"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {value && (
        <button type="button" className="search-clear" aria-label="ล้างคำค้นหา" onClick={onClear}>
          ✕
        </button>
      )}
    </form>
  );
}

function YouTubeStatusBar(props: {
  state: YtState | "typing" | "no-local" | "invalid-link";
  query: string;
  resultCount: number;
  cached: boolean;
  count: number;
  localResults: boolean;
  autoArmed: boolean;
  onSearch: () => void;
  onRetry: () => void;
  onOpenSettings: () => void;
  errorReason?: string;
}) {
  const {
    state,
    query,
    resultCount,
    cached,
    count,
    localResults,
    autoArmed,
    onSearch,
    onRetry,
    onOpenSettings,
    errorReason,
  } = props;
  const chars = Array.from(query).length;
  const canSearch = chars >= 2;
  const countLabel = count > 0 ? `วันนี้เครื่องนี้ค้นไป ${count} ครั้ง` : null;
  const countTitle = "โควต้า YouTube ใช้ร่วมกับมือถือแขก ตัวเลขนี้นับเฉพาะเครื่องนี้";
  let text = "";
  let action: (() => void) | undefined;
  let className = "yt-status";

  if (state === "idle") {
    text = "พิมพ์แล้วเพลงในเครื่องจะขึ้นทันที · กด Enter เพื่อค้นใน YouTube";
  } else if (state === "typing") {
    text = canSearch
      ? `กด Enter เพื่อค้นหา “${query}” ใน YouTube`
      : "พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นใน YouTube";
    if (canSearch) action = onSearch;
  } else if (state === "no-local") {
    text = canSearch
      ? `ไม่เจอในเครื่อง · กด Enter เพื่อค้นหา “${query}” ใน YouTube`
      : "พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นใน YouTube";
    if (autoArmed) text += " (จะค้นให้อัตโนมัติเมื่อหยุดพิมพ์)";
    if (canSearch) action = onSearch;
  } else if (state === "pending") {
    text = "กำลังค้นหาใน YouTube…";
    className += " yt-status-pending";
  } else if (state === "results") {
    text = `YouTube: พบ ${resultCount} คลิปสำหรับ “${query}”${cached ? " · จากแคช" : ""}`;
  } else if (state === "empty") {
    text = localResults
      ? `ไม่พบคลิปใน YouTube สำหรับ “${query}” · เลือกจากเพลงในเครื่องด้านล่างได้`
      : `ไม่พบคลิปใน YouTube สำหรับ “${query}”`;
  } else if (state === "quota") {
    text = "โควต้าค้นหาเต็มสำหรับวันนี้ ลองวางลิงก์ YouTube แทน";
    className += " yt-status-warning";
  } else if (state === "invalid-link") {
    text = "ลิงก์ YouTube ไม่ถูกต้อง";
    className += " yt-status-warning";
  } else if (state === "link") {
    text = "ตรวจพบลิงก์ YouTube · ไม่ใช้โควตาค้นหา";
    className += " yt-status-success";
  } else if (state === "error") {
    text = errorReason?.startsWith("YouTube API key")
      ? errorReason
      : `ค้นหา YouTube ไม่ได้: ${errorReason || "เกิดข้อผิดพลาด"}`;
    className += " yt-status-warning";
  } else {
    text = "ยังไม่ได้ใส่ YouTube API key · แตะเพื่อไปที่ ⚙ ตั้งค่า";
    action = onOpenSettings;
  }

  const content = (
    <>
      {state === "pending" && <span className="spinner" aria-hidden="true" />}
      <span className="yt-dot" aria-hidden="true">●</span>
      <span className="yt-status-copy">
        {text}
        {state === "quota" && (
          <small>เพลงในเครื่องยังค้นได้ตามปกติ · โควต้าจะกลับมาราว 15:00 น.</small>
        )}
      </span>
      {countLabel && (
        <span className={`yt-counter ${count >= HOST_SEARCH_SOFT_LIMIT ? "warning" : ""}`} title={countTitle}>
          {countLabel}
        </span>
      )}
    </>
  );

  if (state === "error") {
    return (
      <div className={className} role="status">
        {content}
        <button type="button" className="retry-button" onClick={onRetry}>ลองอีกครั้ง</button>
      </div>
    );
  }
  if (action) {
    return <button type="button" className={`${className} yt-status-action`} onClick={action}>{content}</button>;
  }
  return <p className={className} role="status">{content}</p>;
}

// App re-renders every 40ms while a song plays (for the lyric clock), which
// would otherwise re-render and re-reconcile this list on every tick even
// though none of what it actually shows changed. Callback identity is
// intentionally ignored; data props still control all visible state.
export const SongSearch = memo(SongSearchImpl, (prev, next) =>
  prev.tab === next.tab &&
  prev.songs === next.songs &&
  prev.filter === next.filter &&
  prev.ytKey === next.ytKey &&
  prev.busy === next.busy &&
  prev.isPlaying === next.isPlaying,
);

function SongSearchImpl(props: SongSearchProps) {
  const {
    tab,
    songs,
    filter,
    setFilter,
    ytKey,
    busy,
    isPlaying,
    onPlay,
    onReserve,
    onOpenSettings,
  } = props;
  const deferred = useDeferredValue(filter);
  const query = filter.trim();
  const deferredQuery = deferred.trim();
  const linkVideoId = youtubeId(query);
  const looksLikeLink = /^(?:https?:\/\/|www\.)/i.test(query) || /(?:youtube\.com|youtu\.be)/i.test(query);
  const invalidLink = looksLikeLink && !linkVideoId;
  const fieldRef = useRef<HTMLInputElement>(null);
  const latestQuery = useRef(query);
  latestQuery.current = query;
  const requestSequence = useRef(0);
  const autoSearched = useRef(new Set<string>());

  const playableSongs = useMemo(() => songs.filter((song) => song.playable), [songs]);
  const searchKeys = useMemo(
    () => playableSongs.map((song) => normalize(`${song.id} ${song.title} ${song.artist}`)),
    [playableSongs],
  );
  const needle = normalize(deferredQuery);
  const shown = useMemo(() => {
    if (linkVideoId) return [];
    if (!needle) return playableSongs.slice(0, 200);
    const out: SongEntry[] = [];
    for (let i = 0; i < playableSongs.length; i += 1) {
      if (searchKeys[i].includes(needle)) {
        out.push(playableSongs[i]);
        if (out.length >= 200) break;
      }
    }
    return out;
  }, [linkVideoId, needle, playableSongs, searchKeys]);
  const hiddenCount = songs.length - playableSongs.length;
  const brokenMatches = useMemo(() => {
    if (!needle || linkVideoId) return [];
    const out: SongEntry[] = [];
    for (const song of songs) {
      if (song.playable) continue;
      if (normalize(`${song.id} ${song.title} ${song.artist}`).includes(needle)) {
        out.push(song);
        if (out.length >= 5) break;
      }
    }
    return out;
  }, [linkVideoId, needle, songs]);

  const [ytResults, setYtResults] = useState<YtResult[]>([]);
  const [ytState, setYtState] = useState<YtState>("idle");
  const [ytQuery, setYtQuery] = useState("");
  const [ytCached, setYtCached] = useState(false);
  const [ytError, setYtError] = useState("");
  const [ytBusy, setYtBusy] = useState(false);
  const [searches, setSearches] = useState(searchCount);
  const [quotaBlocked, setQuotaBlocked] = useState(isQuotaBlocked);
  const [localExpanded, setLocalExpanded] = useState(false);
  const [linkTitle, setLinkTitle] = useState("");
  const [linkAnnouncement, setLinkAnnouncement] = useState("");
  const [pendingPlay, setPendingPlay] = useState<SongEntry | null>(null);
  const linkAnnouncementTimer = useRef<number | undefined>(undefined);

  const currentCache = query ? ytCache.get(query) : undefined;
  const cacheValid = !!currentCache && Date.now() - currentCache.at < YT_TTL_MS;
  const currentResult = ytQuery === query && query !== "";
  const quotaActive = quotaBlocked && isQuotaBlocked();
  const localCount = shown.length;
  const autoArmed =
    !linkVideoId &&
    localCount === 0 &&
    Array.from(query).length >= 3 &&
    !cacheValid &&
    !quotaActive &&
    !!ytKey.trim() &&
    searches < HOST_SEARCH_SOFT_LIMIT &&
    !autoSearched.current.has(query) &&
    !ytBusy;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;
      if (!typing && event.key === "/") {
        event.preventDefault();
        fieldRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function runYouTubeSearch(queryOverride?: string, auto = false) {
    const searchQuery = (queryOverride ?? filter).trim();
    if (ytBusy || Array.from(searchQuery).length < 2 || youtubeId(searchQuery)) return;
    const cached = ytCache.get(searchQuery);
    if (cached && Date.now() - cached.at < YT_TTL_MS) {
      setYtResults(cached.results);
      setYtQuery(searchQuery);
      setYtCached(true);
      setYtError("");
      setYtState(cached.results.length ? "results" : "empty");
      return;
    }
    if (!ytKey.trim()) {
      setYtQuery("");
      setYtState("idle");
      return;
    }
    if (isQuotaBlocked()) {
      setQuotaBlocked(true);
      setYtState("quota");
      return;
    }
    if (auto) autoSearched.current.add(searchQuery);
    const sequence = ++requestSequence.current;
    setYtBusy(true);
    setYtState("pending");
    setYtQuery(searchQuery);
    setYtCached(false);
    setYtError("");
    setSearches(incrementSearchCount());
    try {
      const found = await searchYouTube(searchQuery, ytKey.trim());
      ytCache.set(searchQuery, { at: Date.now(), results: found });
      if (sequence !== requestSequence.current || latestQuery.current !== searchQuery) return;
      setYtResults(found);
      setYtState(found.length ? "results" : "empty");
    } catch (error) {
      const apiError = error as YtError;
      if (isQuotaError({ error: { errors: [{ reason: apiError.reason }] } }, apiError.status ?? 0)) {
        markQuotaBlocked();
        setQuotaBlocked(true);
        if (sequence === requestSequence.current && latestQuery.current === searchQuery) {
          setYtState("quota");
        }
      } else if (sequence === requestSequence.current && latestQuery.current === searchQuery) {
        setYtError(
          apiError.status === 400 && apiError.reason === "keyInvalid"
            ? "YouTube API key ไม่ถูกต้อง · ตรวจที่ ⚙ ตั้งค่า"
            : apiError.reason || apiError.message || "เกิดข้อผิดพลาด",
        );
        setYtState("error");
      }
    } finally {
      if (sequence === requestSequence.current) setYtBusy(false);
    }
  }

  useEffect(() => {
    if (!autoArmed) return;
    const timer = window.setTimeout(() => {
      void runYouTubeSearch(query, true);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [autoArmed, query, ytBusy]);

  useEffect(() => {
    if (ytResults.length > 0) setLocalExpanded(false);
  }, [ytResults.length, ytQuery]);

  useEffect(() => () => window.clearTimeout(linkAnnouncementTimer.current), []);

  function reserveLink() {
    if (!linkVideoId) return;
    const title = linkTitle.trim() || linkVideoId;
    onReserve({ kind: "youtube", videoId: linkVideoId, title });
    setLinkAnnouncement(`จองแล้ว: ${title}`);
    window.clearTimeout(linkAnnouncementTimer.current);
    linkAnnouncementTimer.current = window.setTimeout(() => setLinkAnnouncement(""), 1500);
    setFilter("");
    setLinkTitle("");
  }

  function requestPlay(song: SongEntry) {
    if (isPlaying) setPendingPlay(song);
    else onPlay(song);
  }

  const currentState: YtState | "typing" | "no-local" | "invalid-link" =
    linkVideoId
      ? "link"
      : invalidLink
        ? "invalid-link"
        : !query
          ? "idle"
          : currentResult
            ? ytState
            : Array.from(query).length >= 2 && !ytKey.trim()
              ? "nokey"
              : Array.from(query).length >= 2 && quotaActive
                ? "quota"
                : localCount > 0
                  ? "typing"
                  : "no-local";

  const showYoutube =
    (ytBusy && ytQuery !== "") ||
    (ytQuery !== "" && (ytResults.length > 0 || currentResult && ytState !== "idle"));
  const showEmptyCard = currentResult && ytState === "empty" && localCount === 0;
  const localRows = localExpanded || ytResults.length === 0 ? shown : shown.slice(0, 6);

  return (
    <section className="panel" hidden={tab !== "songs"}>
      <div className="search-head">
        <SearchField
          value={filter}
          onChange={setFilter}
          onSubmit={() => (linkVideoId ? reserveLink() : void runYouTubeSearch())}
          onClear={() => setFilter("")}
          fieldRef={fieldRef}
        />
        <YouTubeStatusBar
          state={currentState}
          query={query}
          resultCount={ytResults.length}
          cached={ytCached}
          count={searches}
          localResults={localCount > 0}
          autoArmed={autoArmed}
          onSearch={() => void runYouTubeSearch()}
          onRetry={() => void runYouTubeSearch(ytQuery || query)}
          onOpenSettings={onOpenSettings}
          errorReason={ytError}
        />
      </div>

      {linkVideoId ? (
        <div className="link-card">
          <div className="link-card-main">
            <span className="badge yt">YouTube</span>
            <span className="hint">{linkVideoId}</span>
          </div>
          <input
            placeholder="ชื่อเพลง (ไม่ใส่ก็ได้)"
            aria-label="ชื่อเพลง (ไม่ใส่ก็ได้)"
            value={linkTitle}
            onChange={(event) => setLinkTitle(event.target.value)}
          />
          <button type="button" className="primary" onClick={reserveLink}>+ จองคลิปจากลิงก์นี้</button>
          <span className="sr-only" aria-live="polite">{linkAnnouncement}</span>
        </div>
      ) : (
        <>
          <section className="local-results">
            <h3 className="local-head">เพลงในเครื่อง · {playableSongs.length} เพลง</h3>
            {hiddenCount > 0 && (
              <p className="hint">ซ่อนเพลงที่เล่นไม่ได้ {hiddenCount} เพลง</p>
            )}
            {localCount === 0 && !showEmptyCard ? (
              <p className="search-empty-line">ไม่พบ “{query}” ในเครื่อง</p>
            ) : (
              <ul className="songs">
                {localRows.map((song) => (
                  <SongRow
                    key={`${song.folder}/${song.id}`}
                    kind="midi"
                    title={song.title}
                    subtitle={`${song.artist} · ${song.id}`}
                    playDisabled={busy}
                    onPlay={() => requestPlay(song)}
                    onReserve={() => onReserve({ kind: "midi", pitch: 0, ...song })}
                  />
                ))}
              </ul>
            )}
            {shown.length >= 200 && (
              <p className="hint cap-hint">แสดง 200 เพลงแรก พิมพ์เพิ่มเพื่อให้แคบลง</p>
            )}
            {ytResults.length > 0 && shown.length > 6 && (
              <button
                type="button"
                className="local-expander"
                onClick={() => setLocalExpanded((expanded) => !expanded)}
              >
                {localExpanded ? "ย่อเพลงในเครื่อง" : `ดูเพลงในเครื่องทั้งหมด (${playableSongs.length})`}
              </button>
            )}
            {brokenMatches.length > 0 && (
              <details className="broken-matches">
                <summary>พบแต่เล่นในเครื่องไม่ได้ ({brokenMatches.length})</summary>
                <ul className="songs">
                  {brokenMatches.map((song) => (
                    <li key={`broken/${song.folder}/${song.id}`} className="song-row broken-row">
                      <span className="badge midi">MIDI</span>
                      <span className="song-main">
                        <strong title={song.title}>{song.title}</strong>
                        <small>{song.artist} · {song.id}</small>
                      </span>
                      <button
                        type="button"
                        disabled={ytBusy}
                        onClick={() => {
                          const brokenQuery = `${song.title} ${song.artist}`.trim();
                          latestQuery.current = brokenQuery;
                          setFilter(brokenQuery);
                          void runYouTubeSearch(brokenQuery);
                        }}
                      >
                        หาใน YouTube แทน
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>

          {showEmptyCard && (
            <div className="search-empty-card">
              <strong>ไม่พบเพลงนี้</strong>
              <span>ลองพิมพ์ชื่อสั้นลง สะกดใหม่ หรือใช้ชื่อนักร้อง · ถ้ามีลิงก์ YouTube วางในช่องค้นหาได้เลย</span>
            </div>
          )}

          {showYoutube && (
            <section className="youtube-results">
              <div className="youtube-separator"><span>YouTube</span></div>
              {ytQuery !== query && ytResults.length > 0 && (
                <h3 className="youtube-head">YouTube: {ytQuery}</h3>
              )}
              {ytBusy && ytQuery === query ? (
                <ul className="songs skeleton-list" aria-label="กำลังค้นหา">
                  {[1, 2, 3].map((item) => <li key={item} className="skeleton-row" aria-hidden="true" />)}
                </ul>
              ) : ytResults.length > 0 ? (
                <ul className="songs">
                  {ytResults.map((result) => (
                    <SongRow
                      key={result.videoId}
                      kind="youtube"
                      title={result.title}
                      subtitle={result.channel}
                      onReserve={() => onReserve({ kind: "youtube", videoId: result.videoId, title: result.title })}
                    />
                  ))}
                </ul>
              ) : null}
            </section>
          )}
        </>
      )}

      {pendingPlay && (
        <div className="confirm-overlay">
          <div className="confirm-box">
            <p>หยุดเพลงที่กำลังร้อง แล้วเล่นเพลงนี้ทันที?</p>
            <p className="hint">ถ้าแค่ต้องการต่อคิว ให้กด “จอง”</p>
            <div className="confirm-actions">
              <button type="button" onClick={() => setPendingPlay(null)}>ยกเลิก</button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  const song = pendingPlay;
                  setPendingPlay(null);
                  onPlay(song);
                }}
              >
                เล่นทันที
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
