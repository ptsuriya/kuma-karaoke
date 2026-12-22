import { useYouTubeTitle, youtubeTitle } from "../youtubeTitle";
import {
  memo,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import type { QueueItem, SongEntry } from "../useQueue";
import { youtubeId } from "../youtube";
import { searchClipDirectory } from "../sync/api";
import { loadSyncConfig } from "../sync/config";
import { CoverArt, type CoverSource } from "./CoverArt";
import { Icon } from "./Icon";

export type YtResult = { videoId: string; title: string; channel: string };
type YtCache = { at: number; results: YtResult[] };
type YtState = "idle" | "pending" | "results" | "empty" | "error" | "quota" | "nokey" | "link";
type YtError = Error & { reason?: string; status?: number };

const ytCache = new Map<string, YtCache>();
const YT_TTL_MS = 10 * 60 * 1000;
const HOST_SEARCH_SOFT_LIMIT = 15;
const QUOTA_BLOCK_KEY = "ytQuotaBlockedDate";

/**
 * Folds text for matching: lower case, no spaces or dots, and no Thai tone
 * marks or signs (U+0E47–U+0E4E), so "เบอร์โทร" is found by typing "เบอรโทร".
 * The backend folds lyrics the same way (player/lyrics.rs).
 */
export const normalize = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .replace(/\u0E4D\u0E32/g, "\u0E33")
    .replace(/[\u0E47-\u0E4E]/g, "")
    .replace(/[\s._-]+/g, "");

/** A lyric search needs this many letters, so one or two letters do not match everything. */
const LYRIC_MIN_LETTERS = 3;
type LyricsSearch = { ready: boolean; songs: { folder: string; id: string }[] };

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

/** When YouTube's daily quota resets (midnight Pacific), as a local HH:MM. */
function quotaResetTime(): string {
  const now = new Date();
  const pacific = new Date(now.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  const offsetMs = now.getTime() - pacific.getTime();
  const nextMidnight = new Date(pacific);
  nextMidnight.setHours(24, 0, 0, 0);
  return new Date(nextMidnight.getTime() + offsetMs).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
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

/** Clips from the server's imported karaoke channels; [] when none or offline. */
export async function directoryClips(query: string): Promise<YtResult[]> {
  const config = loadSyncConfig();
  if (!config.backendUrl || !config.joinCode || Array.from(query.trim()).length < 2) return [];
  try {
    const res = await searchClipDirectory(config.backendUrl, config.joinCode, query.trim());
    return (res.ok ? res.data?.items ?? [] : []).map((clip) => ({
      videoId: clip.video_id,
      title: clip.title,
      channel: clip.channel_title,
    }));
  } catch {
    return [];
  }
}

/**
 * One YouTube search for the stage's quick search, with the same cache, daily
 * count and quota guard as the side panel. Throws a Thai message on failure.
 */
export async function quickYouTubeSearch(query: string, key: string, live = false): Promise<YtResult[]> {
  if (!live) {
    const local = await directoryClips(query);
    if (local.length > 0) return local;
  }
  const cached = ytCache.get(query);
  if (cached && Date.now() - cached.at < YT_TTL_MS) return cached.results;
  if (!key.trim()) throw new Error("ยังไม่ได้ใส่ YouTube API key ในตั้งค่า");
  if (isQuotaBlocked()) throw new Error("โควตาค้น YouTube วันนี้หมดแล้ว วางลิงก์แทนได้");
  incrementSearchCount();
  try {
    const found = await searchYouTube(query, key.trim());
    ytCache.set(query, { at: Date.now(), results: found });
    return found;
  } catch (error) {
    const apiError = error as YtError;
    if (isQuotaError({ error: { errors: [{ reason: apiError.reason }] } }, apiError.status ?? 0)) {
      markQuotaBlocked();
      throw new Error("โควตาค้น YouTube วันนี้หมดแล้ว วางลิงก์แทนได้");
    }
    throw new Error("ค้น YouTube ไม่สำเร็จ ลองใหม่อีกครั้ง");
  }
}

type SongSearchProps = {
  tab: "songs" | "settings";
  songs: SongEntry[];
  /** The library is being scanned; `songs` is not ready yet. */
  libraryLoading: boolean;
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
  cover: CoverSource;
  title: string;
  subtitle: string;
  /** A short tag after the subtitle, e.g. why the song matched. */
  badge?: string;
  onReserve: () => void;
  onPlay?: () => void;
  playDisabled?: boolean;
};

function SongRow({ kind, cover, title, subtitle, badge, onReserve, onPlay, playDisabled }: SongRowProps) {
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
      <CoverArt source={cover} size={kind === "youtube" ? 64 : 40} />
      <span className="song-main">
        <strong title={title}>{title}</strong>
        <small>
          {badge && <span className="match-badge">{badge}</span>}
          {subtitle}
        </small>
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
          <Icon name="play" size={20} />
        </button>
      )}
      <button type="button" className={`primary ${reserved ? "reserved" : ""}`} onClick={reserve}>
        {reserved ? "✓ จองแล้ว" : <><Icon name="plus" size={16} /> จอง</>}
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
      <span className="search-glyph" aria-hidden="true"><Icon name="search" size={22} /></span>
      <input
        ref={fieldRef}
        className="search"
        type="search"
        enterKeyHint="search"
        aria-label="ค้นหาเพลง"
        placeholder="ชื่อเพลง นักร้อง รหัส หรือลิงก์"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {value && (
        <button type="button" className="search-clear" aria-label="ล้างคำค้นหา" onClick={onClear}>
          <Icon name="close" size={18} />
        </button>
      )}
    </form>
  );
}

function YouTubeStatusBar(props: {
  state: YtState | "typing" | "no-local" | "invalid-link";
  query: string;
  resultCount: number;
  cached: boolean | "directory";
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
    text = `YouTube: พบ ${resultCount} คลิปสำหรับ “${query}”${cached === "directory" ? " · จากช่องที่เก็บไว้ ไม่ใช้โควตา · Enter อีกครั้ง = ค้นทั่ว YouTube" : cached ? " · จากแคช" : ""}`;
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
          <small>เพลงในเครื่องยังค้นได้ตามปกติ · โควต้าจะกลับมาราว {quotaResetTime()} น.</small>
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
  prev.libraryLoading === next.libraryLoading &&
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

  // Songs whose lyrics contain the query (G4), playable ones only, after the
  // title and artist matches and without repeating them.
  const songByKey = useMemo(
    () => new Map(playableSongs.map((song) => [`${song.folder}/${song.id}`, song])),
    [playableSongs],
  );
  const [lyricHits, setLyricHits] = useState<{ needle: string; keys: string[] }>({ needle: "", keys: [] });
  const [lyricsPending, setLyricsPending] = useState(false);
  const lyricNeedle =
    !linkVideoId && !props.libraryLoading && Array.from(needle).length >= LYRIC_MIN_LETTERS ? needle : "";
  useEffect(() => {
    if (!lyricNeedle) {
      setLyricsPending(false);
      return;
    }
    let cancelled = false;
    let retry: number | undefined;
    const run = () => {
      invoke<LyricsSearch>("search_lyrics", { query: deferredQuery, limit: 100 })
        .then((result) => {
          if (cancelled) return;
          setLyricsPending(!result.ready);
          if (!result.ready) {
            // The index is still being built; ask again shortly.
            retry = window.setTimeout(run, 2000);
            return;
          }
          setLyricHits({ needle: lyricNeedle, keys: result.songs.map((song) => `${song.folder}/${song.id}`) });
        })
        .catch(() => {
          if (!cancelled) setLyricsPending(false);
        });
    };
    const timer = window.setTimeout(run, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearTimeout(retry);
    };
    // deferredQuery only changes the request when lyricNeedle does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lyricNeedle]);
  const lyricRows = useMemo(() => {
    if (!lyricNeedle || lyricHits.needle !== lyricNeedle) return [];
    const already = new Set(shown.map((song) => `${song.folder}/${song.id}`));
    const out: SongEntry[] = [];
    for (const key of lyricHits.keys) {
      const song = songByKey.get(key);
      if (song && !already.has(key)) out.push(song);
    }
    return out;
  }, [lyricHits, lyricNeedle, shown, songByKey]);

  const [ytResults, setYtResults] = useState<YtResult[]>([]);
  const ytSectionRef = useRef<HTMLElement>(null);
  const ytFromDirectory = useRef(false);
  const [ytState, setYtState] = useState<YtState>("idle");
  const [ytQuery, setYtQuery] = useState("");
  const [ytCached, setYtCached] = useState<boolean | "directory">(false);
  const [ytError, setYtError] = useState("");
  const [ytBusy, setYtBusy] = useState(false);
  const [searches, setSearches] = useState(searchCount);
  const [quotaBlocked, setQuotaBlocked] = useState(isQuotaBlocked);
  const [localExpanded, setLocalExpanded] = useState(false);
  const [linkTitle, setLinkTitle] = useState("");
  const clipTitle = useYouTubeTitle(linkVideoId);
  const [linkAnnouncement, setLinkAnnouncement] = useState("");
  const [pendingPlay, setPendingPlay] = useState<SongEntry | null>(null);
  const linkAnnouncementTimer = useRef<number | undefined>(undefined);

  const currentCache = query ? ytCache.get(query) : undefined;
  const cacheValid = !!currentCache && Date.now() - currentCache.at < YT_TTL_MS;
  const currentResult = ytQuery === query && query !== "";
  const quotaActive = quotaBlocked && isQuotaBlocked();
  const localCount = shown.length + lyricRows.length;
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

  async function runYouTubeSearch(queryOverride?: string, auto = false) {
    const searchQuery = (queryOverride ?? filter).trim();
    if (ytBusy || Array.from(searchQuery).length < 2 || youtubeId(searchQuery)) return;
    // Imported karaoke channels first (free); Enter again searches all of YouTube.
    if (!auto && !(ytFromDirectory.current && ytQuery === searchQuery)) {
      const local = await directoryClips(searchQuery);
      if (local.length > 0) {
        ytFromDirectory.current = true;
        setYtResults(local);
        setYtQuery(searchQuery);
        setYtCached("directory");
        setYtError("");
        setYtState("results");
        return;
      }
    }
    ytFromDirectory.current = false;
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

  // The clips sit below the local songs: bring them into view when they arrive.
  useEffect(() => {
    if (ytResults.length > 0) ytSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [ytResults]);

  useEffect(() => () => window.clearTimeout(linkAnnouncementTimer.current), []);

  async function reserveLink() {
    if (!linkVideoId) return;
    const title = linkTitle.trim() || clipTitle || (await youtubeTitle(linkVideoId)) || "คลิป YouTube";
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
          onSubmit={() => (linkVideoId ? void reserveLink() : void runYouTubeSearch())}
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
            <CoverArt source={{ kind: "youtube", videoId: linkVideoId, title: linkTitle || clipTitle || linkVideoId }} size={96} />
            <span className="link-card-text">
              <strong>{clipTitle ?? (clipTitle === null ? "ไม่พบชื่อคลิป พิมพ์เองได้ด้านล่าง" : "กำลังดูชื่อคลิป…")}</strong>
              <span className="hint">YouTube</span>
            </span>
          </div>
          <input
            placeholder="เปลี่ยนชื่อที่ขึ้นจอ (ไม่ใส่ก็ได้)"
            aria-label="เปลี่ยนชื่อที่ขึ้นจอ (ไม่ใส่ก็ได้)"
            value={linkTitle}
            onChange={(event) => setLinkTitle(event.target.value)}
          />
          <button type="button" className="primary" onClick={() => void reserveLink()}>+ จองคลิปจากลิงก์นี้</button>
          <span className="sr-only" aria-live="polite">{linkAnnouncement}</span>
        </div>
      ) : (
        <>
          <section className="local-results">
            <h3 className="local-head">
              เพลงในเครื่อง · {props.libraryLoading ? "กำลังอ่าน…" : `${playableSongs.length} เพลง`}
            </h3>
            {hiddenCount > 0 && !props.libraryLoading && (
              <p className="hint">ซ่อนเพลงที่เล่นไม่ได้ {hiddenCount} เพลง</p>
            )}
            {props.libraryLoading ? (
              <p className="library-loading" role="status">
                <span className="spinner" aria-hidden="true" />
                กำลังอ่านคลังเพลง… ครั้งแรกหรือหลังอัปเดตโปรแกรมอาจใช้เวลาหลายนาที
              </p>
            ) : localCount === 0 && !showEmptyCard ? (
              <p className="search-empty-line">
                {lyricsPending ? `ยังไม่พบ “${query}” ในชื่อเพลง กำลังค้นในเนื้อร้อง…` : `ไม่พบ “${query}” ในเครื่อง`}
              </p>
            ) : (
              <ul className="songs">
                {localRows.map((song) => (
                  <SongRow
                    key={`${song.folder}/${song.id}`}
                    kind="midi"
                    cover={{ kind: "midi", seed: `${song.folder}/${song.id}`, title: song.title }}
                    title={song.title}
                    subtitle={`${song.artist} · ${song.id}`}
                    playDisabled={busy}
                    onPlay={() => requestPlay(song)}
                    onReserve={() => onReserve({ kind: "midi", pitch: 0, ...song })}
                  />
                ))}
              </ul>
            )}
            {!props.libraryLoading && lyricRows.length > 0 && (
              <>
                <h3 className="local-head lyric-head">เจอคำนี้ในท่อนร้อง ({lyricRows.length} เพลง)</h3>
                <ul className="songs">
                  {(localExpanded || ytResults.length === 0 ? lyricRows : lyricRows.slice(0, 3)).map((song) => (
                    <SongRow
                      key={`lyric/${song.folder}/${song.id}`}
                      kind="midi"
                      cover={{ kind: "midi", seed: `${song.folder}/${song.id}`, title: song.title }}
                      title={song.title}
                      subtitle={`${song.artist} · ${song.id}`}
                      badge="ตรงท่อนร้อง"
                      playDisabled={busy}
                      onPlay={() => requestPlay(song)}
                      onReserve={() => onReserve({ kind: "midi", pitch: 0, ...song })}
                    />
                  ))}
                </ul>
              </>
            )}
            {lyricsPending && localCount > 0 && (
              <p className="hint" role="status">กำลังเตรียมค้นจากเนื้อร้อง ครั้งแรกใช้เวลาไม่กี่วินาที…</p>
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
          </section>

          {showEmptyCard && (
            <div className="search-empty-card">
              <strong>ไม่พบเพลงนี้</strong>
              <span>ลองพิมพ์ชื่อสั้นลง สะกดใหม่ หรือใช้ชื่อนักร้อง · ถ้ามีลิงก์ YouTube วางในช่องค้นหาได้เลย</span>
            </div>
          )}

          {showYoutube && (
            <section className="youtube-results" ref={ytSectionRef}>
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
                      cover={{ kind: "youtube", videoId: result.videoId, title: result.title }}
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
        <div
          className="confirm-overlay"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              setPendingPlay(null);
            }
          }}
        >
          <div className="confirm-box" role="dialog" aria-modal="true" aria-labelledby="play-now-title">
            <p id="play-now-title">หยุดเพลงที่กำลังร้อง แล้วเล่นเพลงนี้ทันที?</p>
            <p className="hint">ถ้าแค่ต้องการต่อคิว ให้กด “จอง”</p>
            <div className="confirm-actions">
              <button type="button" autoFocus onClick={() => setPendingPlay(null)}>ยกเลิก</button>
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
