import { useYouTubeTitle } from "../youtubeTitle";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { QueueItem, SongEntry } from "../useQueue";
import { youtubeId } from "../youtube";
import { CoverArt } from "./CoverArt";
import { normalize, quickYouTubeSearch, type YtResult } from "./SongSearch";

/** Three songs a page plus the YouTube row, so the box stays above the lyrics. */
const PAGE_SIZE = 3;
const MAX_MATCHES = 300;
/** Closes by itself when nobody types for this long. */
const IDLE_CLOSE_MS = 45_000;

type Row =
  | { kind: "midi"; song: SongEntry; lyric: boolean }
  | { kind: "youtube"; videoId: string; title?: string; channel?: string }
  /** "Search YouTube for this": runs the search instead of reserving. */
  | { kind: "ytsearch" };

type LyricsSearch = { ready: boolean; songs: { folder: string; id: string }[] };

/**
 * One-screen mode: with the side console hidden, typing opens this over the
 * top of the stage. Results on the left, the join QR beside them, so a host
 * with a single TV can pick songs without leaving the stage.
 */
export function QuickSearch(props: {
  songs: SongEntry[];
  initial: string;
  joinUrl: string;
  joinCode: string;
  ytKey: string;
  busy: boolean;
  /** A song is playing: playing another now asks first. */
  playing: boolean;
  onReserve: (item: QueueItem) => void;
  onPlay: (song: SongEntry) => void;
  onClose: () => void;
}) {
  const { songs, busy, onReserve, onPlay, onClose } = props;
  const [query, setQuery] = useState(props.initial);
  const [selected, setSelected] = useState(0);
  const [lyricKeys, setLyricKeys] = useState<{ needle: string; keys: string[] }>({ needle: "", keys: [] });
  const field = useRef<HTMLInputElement>(null);
  const [yt, setYt] = useState<{ query: string; results: YtResult[] } | null>(null);
  const [ytBusy, setYtBusy] = useState(false);
  const [ytError, setYtError] = useState("");
  // Shift+Enter over a playing song must be pressed twice (it cuts the singer off).
  const [armedNow, setArmedNow] = useState<string | null>(null);

  useEffect(() => {
    field.current?.focus();
    // Put the caret after the first letter that opened the search.
    const length = field.current?.value.length ?? 0;
    field.current?.setSelectionRange(length, length);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(onClose, IDLE_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [query, selected, onClose]);

  const playable = useMemo(() => songs.filter((song) => song.playable), [songs]);
  const needle = normalize(query);
  const videoId = youtubeId(query);
  const clipTitle = useYouTubeTitle(videoId);

  useEffect(() => {
    if (videoId || Array.from(needle).length < 3) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      invoke<LyricsSearch>("search_lyrics", { query, limit: 20 })
        .then((result) => {
          if (!cancelled && result.ready) {
            setLyricKeys({ needle, keys: result.songs.map((song) => `${song.folder}/${song.id}`) });
          }
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // `query` only matters when `needle` changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needle, videoId]);

  const trimmed = query.trim();
  const ytHere = yt && yt.query === trimmed ? yt : null;
  // Every match, paged PAGE_SIZE at a time; the YouTube row closes each page.
  const items = useMemo<Row[]>(() => {
    if (!needle) return [];
    const out: Row[] = [];
    const seen = new Set<string>();
    for (const song of playable) {
      if (normalize(`${song.id} ${song.title} ${song.artist}`).includes(needle)) {
        out.push({ kind: "midi", song, lyric: false });
        seen.add(`${song.folder}/${song.id}`);
        if (out.length >= MAX_MATCHES) break;
      }
    }
    if (lyricKeys.needle === needle) {
      const byKey = new Map(playable.map((song) => [`${song.folder}/${song.id}`, song]));
      for (const key of lyricKeys.keys) {
        const song = byKey.get(key);
        if (!song || seen.has(key)) continue;
        out.push({ kind: "midi", song, lyric: true });
      }
    }
    return out;
  }, [needle, playable, lyricKeys]);
  const allItems: Row[] = ytHere
    ? [...items, ...ytHere.results.map((clip): Row => ({ kind: "youtube", videoId: clip.videoId, title: clip.title, channel: clip.channel }))]
    : items;
  const pages = Math.max(1, Math.ceil(allItems.length / PAGE_SIZE));
  const [page, setPage] = useState(0);
  const shownPage = Math.min(page, pages - 1);
  const canSearchYoutube = Array.from(trimmed).length >= 2 && props.ytKey.trim() !== "";
  const rows: Row[] = videoId
    ? [{ kind: "youtube", videoId, title: clipTitle ?? undefined }]
    : needle
      ? [
          ...allItems.slice(shownPage * PAGE_SIZE, shownPage * PAGE_SIZE + PAGE_SIZE),
          ...(canSearchYoutube ? [{ kind: "ytsearch" } as Row] : []),
        ]
      : [];

  async function searchYoutube() {
    if (ytBusy) return;
    setYtBusy(true);
    setYtError("");
    try {
      // First press: imported channels (free). After that: all of YouTube.
      const results = await quickYouTubeSearch(trimmed, props.ytKey, ytHere !== null);
      setYt({ query: trimmed, results });
      if (results.length === 0) setYtError(`ไม่พบ “${trimmed}” ใน YouTube`);
      else {
        setPage(Math.floor(items.length / PAGE_SIZE));
        setSelected(items.length % PAGE_SIZE);
      }
    } catch (error) {
      setYtError((error as Error).message);
    } finally {
      setYtBusy(false);
    }
  }

  useEffect(() => {
    setSelected(0);
    setPage(0);
    setArmedNow(null);
  }, [needle]);

  function turnPage(delta: number) {
    const next = Math.max(0, Math.min(pages - 1, shownPage + delta));
    if (next === shownPage) return;
    setPage(next);
    setSelected(0);
  }

  function choose(row: Row | undefined, now: boolean) {
    if (!row) return;
    if (row.kind === "ytsearch") {
      void searchYoutube();
      return;
    }
    if (row.kind === "youtube") {
      onReserve({ kind: "youtube", videoId: row.videoId, title: row.title || "คลิป YouTube" });
    } else if (now) {
      if (busy) return;
      const key = `${row.song.folder}/${row.song.id}`;
      if (props.playing && armedNow !== key) {
        setArmedNow(key);
        return;
      }
      onPlay(row.song);
    } else {
      onReserve({ kind: "midi", pitch: 0, ...row.song });
    }
    onClose();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      if (selected >= rows.length - 1 && shownPage < pages - 1) turnPage(1);
      else setSelected((index) => Math.min(rows.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (selected === 0 && shownPage > 0) {
        setPage(shownPage - 1);
        setSelected(PAGE_SIZE - 1);
      } else setSelected((index) => Math.max(0, index - 1));
    } else if (event.key === "PageDown" || event.key === "ArrowRight" && event.altKey) {
      event.preventDefault();
      turnPage(1);
    } else if (event.key === "PageUp" || event.key === "ArrowLeft" && event.altKey) {
      event.preventDefault();
      turnPage(-1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(rows[selected], event.shiftKey || event.ctrlKey);
    }
  }

  return (
    <div className="quick" role="dialog" aria-label="ค้นเพลง">
      <div className="quick-main">
        <input
          ref={field}
          className="quick-field"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="พิมพ์ชื่อเพลง นักร้อง รหัส หรือท่อนร้อง"
          aria-label="ค้นเพลง"
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls="quick-results"
          aria-activedescendant={rows.length > 0 ? `quick-row-${selected}` : undefined}
          spellCheck={false}
          autoComplete="off"
        />
        {rows.length > 0 ? (
          <ul id="quick-results" className="quick-results" role="listbox">
            {rows.map((row, index) => (
              <li
                key={row.kind === "ytsearch" ? "ytsearch" : row.kind === "youtube" ? row.videoId : `${row.song.folder}/${row.song.id}`}
                id={`quick-row-${index}`}
                role="option"
                aria-selected={index === selected}
                className={index === selected ? "is-on" : ""}
                onMouseEnter={() => setSelected(index)}
                onClick={() => choose(row, false)}
              >
                <b>{row.kind === "ytsearch" ? "▶" : shownPage * PAGE_SIZE + index + 1}</b>
                {row.kind === "ytsearch" ? (
                  <span className="quick-ytsearch">
                    <strong>
                      {ytBusy ? "กำลังค้น YouTube…" : ytHere ? `ค้น “${trimmed}” ทั่ว YouTube` : `ค้น “${trimmed}” ใน YouTube`}
                    </strong>
                    <small>{ytError || (ytHere ? "ใช้โควตา YouTube" : "คลิปจากช่องที่เก็บไว้ก่อน ไม่ใช้โควตา")}</small>
                  </span>
                ) : row.kind === "youtube" ? (
                  <>
                    <CoverArt source={{ kind: "youtube", videoId: row.videoId, title: row.title ?? "YouTube" }} size={32} />
                    <span>
                      <strong>{row.title || "คลิป YouTube"}</strong>
                      <small>YouTube{row.channel ? ` · ${row.channel}` : ""}</small>
                    </span>
                  </>
                ) : (
                  <>
                    <CoverArt
                      source={{ kind: "midi", seed: `${row.song.folder}/${row.song.id}`, title: row.song.title }}
                      size={32}
                    />
                    <span>
                      <strong>{row.song.title}</strong>
                      <small>
                        {row.lyric && <span className="match-badge">ตรงท่อนร้อง</span>}
                        {row.song.artist} · {row.song.id}
                      </small>
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="quick-empty">{needle ? `ไม่พบ “${query}” ในเครื่อง` : "พิมพ์เพื่อค้นเพลงในเครื่อง ใน YouTube หรือวางลิงก์ YouTube"}</p>
        )}
        {pages > 1 && (
          <div className="quick-pager">
            <button type="button" aria-label="หน้าก่อน" disabled={shownPage === 0} onMouseDown={(event) => event.preventDefault()} onClick={() => turnPage(-1)}>
              ◀
            </button>
            <span>
              หน้า {shownPage + 1}/{pages} · {allItems.length} รายการ
            </span>
            <button type="button" aria-label="หน้าถัดไป" disabled={shownPage >= pages - 1} onMouseDown={(event) => event.preventDefault()} onClick={() => turnPage(1)}>
              ▶
            </button>
          </div>
        )}
        {armedNow && (
          <p className="quick-warn" role="alert">
            มีเพลงกำลังเล่นอยู่ กด Shift+Enter อีกครั้งเพื่อตัดเพลงนั้นแล้วเล่นเพลงนี้ทันที (Enter = จองต่อคิว)
          </p>
        )}
        <p className="quick-hint">
          <kbd>↑</kbd> <kbd>↓</kbd> เลือก (เลยแถวสุดท้าย = หน้าถัดไป) · <kbd>PgDn</kbd> <kbd>PgUp</kbd> เปลี่ยนหน้า · <kbd>Enter</kbd> จอง · <kbd>Shift</kbd>+<kbd>Enter</kbd> เล่นทันที ·{" "}
          <kbd>Esc</kbd> ปิด
        </p>
      </div>
    </div>
  );
}
