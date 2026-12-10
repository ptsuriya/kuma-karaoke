import { label, midiPitch, type QueueItem } from "../useQueue";
import { YOUTUBE_AUDIO_AVAILABLE } from "../youtube";
import { CoverArt, coverFor } from "./CoverArt";
import { Icon } from "./Icon";

function QueueKey(props: { item: QueueItem; onChange: (pitch: number) => void }) {
  // A queue item saved before T-K2 landed has no `pitch` field; midiPitch()
  // turns that undefined into 0 instead of propagating NaN.
  const pitch = midiPitch(props.item.pitch);
  return (
    <span className="q-key" role="group" aria-label={`คีย์ ${label(props.item)}`}>
      <button
        type="button"
        aria-label={`ลดคีย์ ${label(props.item)}`}
        disabled={pitch <= -6}
        onClick={() => props.onChange(pitch - 1)}
      >
        <Icon name="minus" size={14} />
      </button>
      <b className={pitch !== 0 ? "is-changed" : undefined}>{pitch > 0 ? `+${pitch}` : pitch}</b>
      <button
        type="button"
        aria-label={`เพิ่มคีย์ ${label(props.item)}`}
        disabled={pitch >= 6}
        onClick={() => props.onChange(pitch + 1)}
      >
        <Icon name="plus" size={14} />
      </button>
    </span>
  );
}

export function QueuePanel(props: {
  queue: QueueItem[];
  updateQueue: (change: (items: QueueItem[]) => QueueItem[]) => void;
  /** How the change to the first item will sound, or null when idle. */
  transitionStatus: string | null;
}) {
  const { queue, updateQueue, transitionStatus } = props;

  function setPitch(index: number, pitch: number) {
    updateQueue((items) =>
      items.map((item, i) => (i === index ? { ...item, pitch: midiPitch(pitch) } : item)),
    );
  }

  function moveToTop(index: number) {
    updateQueue((items) => {
      if (index <= 0 || index >= items.length) return items;
      const next = items.slice();
      const [item] = next.splice(index, 1);
      return [item, ...next];
    });
  }

  return (
    <section className="queue" aria-label="คิวเพลง">
      <header className="queue-head">
        <h2>
          <Icon name="list" size={18} /> คิวเพลง
          <b className="count">{queue.length}</b>
        </h2>
        {transitionStatus && <span className="queue-transition">{transitionStatus}</span>}
      </header>
      {queue.length === 0 ? (
        <p className="queue-empty">ยังไม่มีเพลงในคิว · กด “จอง” ที่เพลงด้านล่าง</p>
      ) : (
        <ol className="queue-list">
          {queue.map((item, index) => (
            <li key={`${item.requestId ?? ""}${index}`} className={index === 0 ? "q-item is-next" : "q-item"}>
              <span className="q-num">{index === 0 ? "ถัดไป" : index + 1}</span>
              <CoverArt source={coverFor(item)} size={40} />
              <span className="q-main">
                <strong title={item.title}>{item.title}</strong>
                <small>
                  <span className={`src ${item.kind === "midi" ? "src-midi" : "src-yt"}`}>
                    {item.kind === "midi" ? "MIDI" : "YouTube"}
                  </span>
                  {item.kind === "midi" && item.artist}
                  {item.singerName?.trim() && (
                    <span className="q-singer">
                      <Icon name="mic" size={12} />
                      {item.singerName.trim()}
                    </span>
                  )}
                </small>
              </span>
              {(item.kind === "midi" || YOUTUBE_AUDIO_AVAILABLE) && (
                <QueueKey item={item} onChange={(pitch) => setPitch(index, pitch)} />
              )}
              <span className="q-actions">
                {index > 0 && (
                  <button
                    type="button"
                    aria-label={`เลื่อน ${label(item)} ขึ้นเป็นเพลงถัดไป`}
                    title="เลื่อนขึ้นเป็นเพลงถัดไป"
                    onClick={() => moveToTop(index)}
                  >
                    <Icon name="toTop" size={16} />
                  </button>
                )}
                <button
                  type="button"
                  className="q-remove"
                  aria-label={`ลบ ${label(item)}`}
                  title="ลบออกจากคิว"
                  onClick={() => updateQueue((items) => items.filter((_, i) => i !== index))}
                >
                  <Icon name="close" size={16} />
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
