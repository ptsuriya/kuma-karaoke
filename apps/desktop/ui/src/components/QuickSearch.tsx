import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { QueueItem, SongEntry } from "../useQueue";
import { youtubeId } from "../youtube";
import { CoverArt } from "./CoverArt";
import { normalize, quickYouTubeSearch, type YtResult } from "./SongSearch";

/** Few rows, so the box stays above the lyrics on the stage. */
const MAX_ROWS = 4;
const MAX_CLIPS = 5;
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
  const ytRows: Row[] =
    yt && yt.query === trimmed
      ? yt.results.slice(0, MAX_CLIPS).map((clip) => ({ kind: "youtube", videoId: clip.videoId, title: clip.title, channel: clip.channel }))
      : Array.from(trimmed).length >= 2 && props.ytKey.trim()
        ? [{ kind: "ytsearch" }]
        : [];
  const localRows = useMemo<Row[]>(() => {
    if (!needle) return [];
    const out: Row[] = [];
    const seen = new Set<string>();
    for (const song of playable) {
      if (normalize(`${song.id} ${song.title} ${song.artist}`).includes(needle)) {
        out.push({ kind: "midi", song, lyric: false });
        seen.add(`${song.folder}/${song.id}`);
        if (out.length >= MAX_ROWS) return out;
      }
    }
    if (lyricKeys.needle === needle) {
      const byKey = new Map(playable.map((song) => [`${song.folder}/${song.id}`, song]));
      for (const key of lyricKeys.keys) {
        const song = byKey.get(key);
        if (!song || seen.has(key)) continue;
        out.push({ kind: "midi", song, lyric: true });
        if (out.length >= MAX_ROWS) break;
      }
    }
    return out;
  }, [needle, playable, lyricKeys]);
  const rows: Row[] = videoId ? [{ kind: "youtube", videoId }] : needle ? [...localRows, ...ytRows] : [];

  async function searchYoutube() {
    if (ytBusy) return;
    setYtBusy(true);
    setYtError("");
    try {
      const results = await quickYouTubeSearch(trimmed, props.ytKey);
      setYt({ query: trimmed, results });
      if (results.length === 0) setYtError(`ไม่พบ “${trimmed}” ใน YouTube`);
      else setSelected(localRows.length);
    } catch (error) {
      setYtError((error as Error).message);
    } finally {
      setYtBusy(false);
    }
  }

  useEffect(() => setSelected(0), [needle]);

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
      setSelected((index) => Math.min(rows.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((index) => Math.max(0, index - 1));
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
                <b>{index + 1}</b>
                {row.kind === "ytsearch" ? (
                  <span className="quick-ytsearch">
                    <strong>{ytBusy ? "กำลังค้น YouTube…" : `ค้น “${trimmed}” ใน YouTube`}</strong>
                    <small>{ytError || "กด Enter เพื่อค้น"}</small>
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
                        {row.lyric && <span className="match-badge">เนื้อร้อง</span>}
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
        <p className="quick-hint">
          <kbd>↑</kbd> <kbd>↓</kbd> เลือก · <kbd>Enter</kbd> จอง · <kbd>Shift</kbd>+<kbd>Enter</kbd> เล่นทันที ·{" "}
          <kbd>Esc</kbd> ปิด
        </p>
      </div>
    </div>
  );
}
