import { label, midiPitch, type QueueItem } from "../useQueue";
import { YOUTUBE_AUDIO_AVAILABLE } from "../youtube";

export function QueuePanel(props: {
  queue: QueueItem[];
  updateQueue: (change: (items: QueueItem[]) => QueueItem[]) => void;
}) {
  const { queue, updateQueue } = props;

  function setPitch(index: number, pitch: number) {
    updateQueue((items) =>
      items.map((item, i) =>
        i === index
          ? { ...item, pitch: midiPitch(pitch) }
          : item,
      ),
    );
  }

  return (
    <section className="queue">
      <h2>
        คิวเพลง <b>{queue.length}</b>
      </h2>
      {queue.length === 0 && <p className="hint">ยังไม่มีเพลงในคิว</p>}
      <ol>
        {queue.map((item, index) => (
          <li key={index}>
            <b>{index + 1}</b>
            <span>{label(item)}</span>
              {(item.kind === "midi" || YOUTUBE_AUDIO_AVAILABLE) && (
              <span className="pitch-control">
                {(() => {
                  // A queue item saved before T-K2 landed has no `pitch`
                  // field; midiPitch() turns that undefined into 0 instead
                  // of propagating NaN through the +/- arithmetic below.
                  const pitch = midiPitch(item.pitch);
                  return (
                    <>
                      <button
                        type="button"
                        aria-label={`ลดคีย์ ${label(item)}`}
                        disabled={pitch <= -6}
                        onClick={() => setPitch(index, pitch - 1)}
                      >
                        -
                      </button>
                      <b>{pitch > 0 ? `+${pitch}` : pitch}</b>
                      <button
                        type="button"
                        aria-label={`เพิ่มคีย์ ${label(item)}`}
                        disabled={pitch >= 6}
                        onClick={() => setPitch(index, pitch + 1)}
                      >
                        +
                      </button>
                    </>
                  );
                })()}
              </span>
              )}
            <button
              type="button"
              aria-label={`ลบ ${label(item)}`}
              onClick={() =>
                updateQueue((items) => items.filter((_, i) => i !== index))
              }
            >
              ✕
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
