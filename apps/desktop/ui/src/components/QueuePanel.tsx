import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import {
  label,
  midiPitch,
  songTempo,
  TEMPO_MAX,
  TEMPO_MIN,
  TEMPO_STEP,
  tempoLabel,
  type QueueItem,
} from "../useQueue";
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

function QueueTempo(props: { item: QueueItem; onChange: (tempo: number) => void }) {
  const tempo = songTempo(props.item.tempo);
  const note =
    props.item.kind === "youtube" ? "YouTube ใช้ความเร็วที่ใกล้ที่สุดที่คลิปมีให้" : undefined;
  return (
    <span className="q-key q-tempo" role="group" aria-label={`ความเร็ว ${label(props.item)}`} title={note}>
      <button
        type="button"
        aria-label={`ลดความเร็ว ${label(props.item)}`}
        disabled={tempo <= TEMPO_MIN + 1e-9}
        onClick={() => props.onChange(tempo - TEMPO_STEP)}
      >
        <Icon name="minus" size={14} />
      </button>
      <b className={tempo !== 1 ? "is-changed" : undefined}>{tempoLabel(tempo)}</b>
      <button
        type="button"
        aria-label={`เพิ่มความเร็ว ${label(props.item)}`}
        disabled={tempo >= TEMPO_MAX - 1e-9}
        onClick={() => props.onChange(tempo + TEMPO_STEP)}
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

  function setTempo(index: number, tempo: number) {
    updateQueue((items) =>
      items.map((item, i) => (i === index ? { ...item, tempo: songTempo(tempo) } : item)),
    );
  }

  // Mouse drag to reorder. Pointer events rather than HTML5 drag and drop:
  // inside Tauri on Windows the window takes native drags for file drops,
  // so draggable elements never fire their events there.
  const listRef = useRef<HTMLOListElement>(null);
  const press = useRef<{
    item: QueueItem;
    from: number;
    to: number;
    startY: number;
    startScroll: number;
    rows: { top: number; height: number }[];
    shift: number;
    pointerId: number;
    active: boolean;
  } | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number; dy: number; shift: number } | null>(null);
  const [settling, setSettling] = useState(false);

  // A song starting or a guest request arriving mid-drag changes the
  // indexes under the pointer: drop the drag rather than move the wrong row.
  useEffect(() => {
    if (press.current?.active) setDrag(null);
    press.current = null;
  }, [queue]);

  function onPointerDown(event: PointerEvent<HTMLLIElement>, index: number) {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button, input, a")) return;
    const list = listRef.current;
    if (!list) return;
    const rows = Array.from(list.children, (child) => {
      const row = child as HTMLElement;
      return { top: row.offsetTop, height: row.offsetHeight };
    });
    const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
    press.current = {
      item: queue[index],
      from: index,
      to: index,
      startY: event.clientY,
      startScroll: list.scrollTop,
      rows,
      shift: rows[index].height + gap,
      pointerId: event.pointerId,
      active: false,
    };
  }

  function onPointerMove(event: PointerEvent<HTMLLIElement>) {
    const current = press.current;
    const list = listRef.current;
    if (!current || !list || event.pointerId !== current.pointerId) return;
    const moved = event.clientY - current.startY;
    if (!current.active) {
      if (Math.abs(moved) < 5) return;
      current.active = true;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Without capture the drag still follows while the pointer stays over the list.
      }
    }
    const box = list.getBoundingClientRect();
    if (event.clientY < box.top + 28) list.scrollTop -= 10;
    else if (event.clientY > box.bottom - 28) list.scrollTop += 10;
    const dy = moved + list.scrollTop - current.startScroll;
    const own = current.rows[current.from];
    const centre = own.top + own.height / 2 + dy;
    let to = 0;
    current.rows.forEach((row, i) => {
      if (i !== current.from && row.top + row.height / 2 < centre) to += 1;
    });
    current.to = to;
    setDrag({ from: current.from, to, dy, shift: current.shift });
  }

  function onPointerUp(event: PointerEvent<HTMLLIElement>) {
    const current = press.current;
    if (!current || event.pointerId !== current.pointerId) return;
    press.current = null;
    if (!current.active) return;
    // Rows jump to their new places without sliding back from the drag offsets.
    setSettling(true);
    requestAnimationFrame(() => requestAnimationFrame(() => setSettling(false)));
    setDrag(null);
    if (event.type === "pointercancel" || current.to === current.from) return;
    updateQueue((items) => {
      const at = items.indexOf(current.item);
      if (at < 0) return items;
      const next = items.slice();
      next.splice(at, 1);
      next.splice(Math.min(current.to, next.length), 0, current.item);
      return next;
    });
  }

  function rowStyle(index: number): CSSProperties | undefined {
    if (!drag) return undefined;
    if (index === drag.from) return { transform: `translateY(${drag.dy}px)` };
    if (drag.from < index && index <= drag.to) return { transform: `translateY(${-drag.shift}px)` };
    if (drag.to <= index && index < drag.from) return { transform: `translateY(${drag.shift}px)` };
    return undefined;
  }

  // The last removed song, for one-click undo (a mis-click must not lose a guest's request).
  const [removed, setRemoved] = useState<{ item: QueueItem; index: number } | null>(null);
  useEffect(() => {
    if (!removed) return;
    const timer = window.setTimeout(() => setRemoved(null), 8000);
    return () => window.clearTimeout(timer);
  }, [removed]);

  function removeAt(index: number) {
    const item = queue[index];
    if (!item) return;
    setRemoved({ item, index });
    updateQueue((items) => items.filter((_, i) => i !== index));
  }

  function undoRemove() {
    if (!removed) return;
    const { item, index } = removed;
    setRemoved(null);
    updateQueue((items) => [...items.slice(0, index), item, ...items.slice(index)]);
  }

  /** Alt+↑ / Alt+↓ on a focused row moves it one place (keyboard reorder). */
  function moveBy(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= queue.length) return;
    updateQueue((items) => {
      const next = items.slice();
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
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
      {removed && (
        <p className="queue-undo" role="status">
          ลบ “{label(removed.item)}” แล้ว
          <button type="button" onClick={undoRemove}>
            เลิกทำ
          </button>
        </p>
      )}
      {queue.length === 0 ? (
        <p className="queue-empty">ยังไม่มีเพลงในคิว · กด “จอง” ที่เพลงด้านล่าง</p>
      ) : (
        <ol
          ref={listRef}
          className={`queue-list${drag ? " is-dragging" : ""}${settling ? " is-settling" : ""}`}
        >
          {queue.map((item, index) => (
            <li
              key={`${item.requestId ?? ""}${index}`}
              className={`q-item${index === 0 ? " is-next" : ""}${drag?.from === index ? " is-lifted" : ""}`}
              style={rowStyle(index)}
              title="ลากเพื่อเลื่อนลำดับ · หรือเลือกแล้วกด Alt+↑ / Alt+↓"
              tabIndex={0}
              onKeyDown={(event) => {
                if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
                event.preventDefault();
                moveBy(index, event.key === "ArrowUp" ? -1 : 1);
              }}
              onPointerDown={(event) => onPointerDown(event, index)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            >
              <span className="q-num">
                <span className="q-num-text">{index === 0 ? "ถัดไป" : index + 1}</span>
                <Icon name="grip" size={18} />
              </span>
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
              <span className="q-adjust">
                {(item.kind === "midi" || YOUTUBE_AUDIO_AVAILABLE) && (
                  <QueueKey item={item} onChange={(pitch) => setPitch(index, pitch)} />
                )}
                <QueueTempo item={item} onChange={(tempo) => setTempo(index, tempo)} />
              </span>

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
                  onClick={() => removeAt(index)}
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
