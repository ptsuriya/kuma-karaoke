import { label, type QueueItem } from "../useQueue";

export function QueuePanel(props: {
  queue: QueueItem[];
  updateQueue: (change: (items: QueueItem[]) => QueueItem[]) => void;
}) {
  const { queue, updateQueue } = props;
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
