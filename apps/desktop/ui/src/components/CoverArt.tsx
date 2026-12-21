import { memo, useState } from "react";

// Cover art without image files (docs/PLAN-event.md §2): MIDI songs get a
// gradient hued by an FNV-1a hash of folder/id and the title's first
// grapheme (Intl.Segmenter keeps Thai vowel and tone marks attached).
// YouTube clips use the clip's own thumbnail.

const graphemes =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter("th", { granularity: "grapheme" })
    : null;

function fnv1a(text: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function firstGrapheme(title: string) {
  const trimmed = title.trim();
  if (!trimmed) return "♪";
  if (!graphemes) return Array.from(trimmed)[0];
  const first = graphemes.segment(trimmed)[Symbol.iterator]().next().value;
  return first?.segment ?? Array.from(trimmed)[0];
}

export type CoverSource =
  | { kind: "midi"; seed: string; title: string }
  | { kind: "youtube"; videoId: string; title: string };

function CoverArtImpl({ source, size = 44 }: { source: CoverSource; size?: number }) {
  const [broken, setBroken] = useState(false);
  const style = { "--cover-size": `${size}px` } as React.CSSProperties;

  if (source.kind === "youtube" && !broken) {
    return (
      <span className="cover cover-yt" style={style}>
        <img
          src={`https://i.ytimg.com/vi/${source.videoId}/mqdefault.jpg`}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setBroken(true)}
        />
      </span>
    );
  }

  const seed = source.kind === "midi" ? source.seed : source.videoId;
  const hash = fnv1a(seed);
  const hue = hash % 360;
  // A little lightness spread, so a list of covers is not one flat pastel.
  const light = 74 + ((hash >>> 9) % 11);
  return (
    <span
      className={`cover ${source.kind === "youtube" ? "cover-yt-fallback" : "cover-midi"}`}
      style={{ ...style, "--cover-hue": hue, "--cover-light": `${light}%` } as React.CSSProperties}
      aria-hidden="true"
    >
      {firstGrapheme(source.title)}
    </span>
  );
}

export const CoverArt = memo(
  CoverArtImpl,
  (prev, next) =>
    prev.size === next.size &&
    prev.source.kind === next.source.kind &&
    prev.source.title === next.source.title &&
    (prev.source.kind === "midi"
      ? prev.source.seed === (next.source as { seed: string }).seed
      : prev.source.videoId === (next.source as { videoId: string }).videoId),
);

/** Cover for a queue item or a song that is playing. */
export function coverFor(item: {
  kind: "midi" | "youtube";
  title: string;
  folder?: string;
  id?: string;
  videoId?: string;
}): CoverSource {
  return item.kind === "youtube" && item.videoId
    ? { kind: "youtube", videoId: item.videoId, title: item.title }
    : { kind: "midi", seed: `${item.folder ?? ""}/${item.id ?? item.title}`, title: item.title };
}
