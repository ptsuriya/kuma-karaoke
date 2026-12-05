import type { SongEntry } from "../useQueue";

export function SongSearch(props: {
  tab: "songs" | "youtube" | "settings";
  songs: SongEntry[];
  filter: string;
  setFilter: (value: string) => void;
  busy: boolean;
  onPlay: (song: SongEntry) => void;
  onReserve: (song: SongEntry) => void;
}) {
  const { tab, songs, filter, setFilter, busy, onPlay, onReserve } = props;
  const needle = filter.trim().toLowerCase();
  const shown = songs.filter((song) =>
    `${song.id} ${song.title} ${song.artist}`.toLowerCase().includes(needle),
  );

  return (
    <section className="panel" hidden={tab !== "songs"}>
      <input
        className="search"
        placeholder="ค้นหาชื่อเพลง นักร้อง หรือรหัส"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <ul className="songs">
        {shown.map((song) => (
          <li key={`${song.folder}/${song.id}`}>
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
              onClick={() => onReserve(song)}
            >
              จอง
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
