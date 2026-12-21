import type { QueueItem } from "../useQueue";
import { MYSTERY_NAME } from "../avatars";
import { AvatarBadge } from "./AvatarBadge";

/** How long the "next singer" screen stays before the song starts. */
export const INTRO_MS = 5000;

/**
 * Between songs: the next singer steps up. A slanted band slides in, their
 * avatar lands in a burst of light, and the song is named below.
 */
export function IntroScreen({ item }: { item: QueueItem }) {
  const name = item.singerName?.trim() || "";
  const mystery = !name || name === MYSTERY_NAME || item.avatar?.kind === "mystery";
  const avatar = mystery ? { kind: "mystery" as const } : item.avatar;
  const artist = item.kind === "midi" ? item.artist : "YouTube";
  return (
    <div className="intro-screen" role="status" aria-live="polite">
      <div className="intro-rays" aria-hidden="true" />
      <div className="intro-band">
        <p className="intro-kicker">ผู้ท้าชิงคนต่อไป!</p>
        <p className="intro-name">{mystery ? MYSTERY_NAME : name}</p>
        <p className="intro-strip">
          <span>ส่งไมค์ให้</span>
          <strong>{item.title}</strong>
          <small>{artist}</small>
        </p>
      </div>
      <div className="intro-avatar">
        <span className="intro-burst" aria-hidden="true" />
        <AvatarBadge avatar={avatar} name={name} size={260} />
      </div>
      <div className="intro-timer" aria-hidden="true">
        <i style={{ animationDuration: `${INTRO_MS}ms` }} />
      </div>
    </div>
  );
}
