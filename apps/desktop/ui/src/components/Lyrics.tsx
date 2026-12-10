import type { CSSProperties } from "react";

export type Segment = { text: string; start: number };
export type Line = { segments: Segment[]; end: number };

/** Lead-in shown before a line, in seconds (one dot per second). */
const COUNTDOWN_S = 4;
/** A gap this long before a line counts as a break worth a countdown. */
const BREAK_GAP_S = 4;
/** A gap this long gets an "instrumental" label while it lasts. */
const INSTRUMENTAL_GAP_S = 8;

export type LyricState = {
  /** Index of the line being sung, or the next one during a gap. */
  current: number;
  /** Seconds until the current line starts (negative once it has). */
  lead: number;
  /** Dots left before the line starts, 0 when no countdown is shown. */
  countdown: number;
  /** The song has not reached its first line yet. */
  intro: boolean;
  /** A long gap between lines is playing. */
  instrumental: boolean;
  /** Every line has been sung. */
  outro: boolean;
};

export function lyricState(lines: Line[], now: number): LyricState {
  if (lines.length === 0) {
    return { current: 0, lead: 0, countdown: 0, intro: false, instrumental: false, outro: false };
  }
  let current = 0;
  while (current + 1 < lines.length && now >= lines[current].end) current += 1;
  const line = lines[current];
  const start = line.segments[0]?.start ?? 0;
  const previousEnd = current > 0 ? lines[current - 1].end : 0;
  const gap = start - previousEnd;
  const lead = start - now;
  const breakBefore = current === 0 || gap >= BREAK_GAP_S;
  return {
    current,
    lead,
    countdown: breakBefore && lead > 0 && lead <= COUNTDOWN_S ? Math.ceil(lead) : 0,
    intro: current === 0 && lead > 1.5,
    instrumental: current > 0 && gap >= INSTRUMENTAL_GAP_S && lead > COUNTDOWN_S,
    outro: current === lines.length - 1 && now > line.end + 1.5,
  };
}

function LyricLine(props: { line?: Line; now: number; slot: "top" | "bottom"; active: boolean }) {
  const { line, now, slot, active } = props;
  if (!line) return <p className={`lyric lyric-${slot}`} aria-hidden="true">{" "}</p>;
  return (
    <p className={`lyric lyric-${slot}${active ? " is-active" : ""}`}>
      {line.segments.map((segment, index) => {
        const end = line.segments[index + 1]?.start ?? line.end;
        const length = Math.max(0.05, end - segment.start);
        const progress = Math.min(1, Math.max(0, (now - segment.start) / length));
        return (
          <span
            key={index}
            className="seg"
            data-text={segment.text}
            style={{ "--p": progress } as CSSProperties}
          >
            {segment.text}
          </span>
        );
      })}
    </p>
  );
}

function Countdown({ dots, slot }: { dots: number; slot: "top" | "bottom" }) {
  return (
    <div className={`countdown countdown-${slot}`} aria-label={`เริ่มร้องใน ${dots}`}>
      {Array.from({ length: COUNTDOWN_S }, (_, index) => (
        <i key={index} className={index < dots ? "on" : ""} />
      ))}
    </div>
  );
}

/**
 * Two alternating lyric rows, as on a karaoke screen: the top row sits to the
 * left and the bottom row to the right. Each segment fills with colour over
 * its own duration, so the sweep follows the singer within a syllable too.
 */
export function Lyrics({ lines, now }: { lines: Line[]; now: number }) {
  const state = lyricState(lines, now);
  const { current } = state;
  const top = current % 2 === 0 ? lines[current] : lines[current + 1];
  const bottom = current % 2 === 0 ? lines[current + 1] : lines[current];
  const activeSlot = current % 2 === 0 ? "top" : "bottom";

  return (
    <div className={`lyrics${state.outro ? " is-outro" : ""}`}>
      {state.instrumental && (
        <p className="instrumental">
          <span aria-hidden="true">♪</span> ดนตรี · อีก {Math.ceil(state.lead)} วินาที
        </p>
      )}
      <div className="lyric-row">
        {state.countdown > 0 && activeSlot === "top" && <Countdown dots={state.countdown} slot="top" />}
        <LyricLine line={top} now={now} slot="top" active={activeSlot === "top"} />
      </div>
      <div className="lyric-row">
        {state.countdown > 0 && activeSlot === "bottom" && <Countdown dots={state.countdown} slot="bottom" />}
        <LyricLine line={bottom} now={now} slot="bottom" active={activeSlot === "bottom"} />
      </div>
    </div>
  );
}
