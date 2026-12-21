import type { QueueItem } from "../useQueue";
import { MYSTERY_NAME } from "../avatars";
import { AvatarBadge } from "./AvatarBadge";
import { characterSvg } from "../character";

/** How long the "next singer" screen stays before the song starts. */
export const INTRO_MS = 5000;

/**
 * Between songs: the song's name, then who gets the mic, with their avatar
 * landing in a burst of light on the right.
 */
export function IntroScreen({ item }: { item: QueueItem }) {
  const name = item.singerName?.trim() || "";
  const mystery = !name || name === MYSTERY_NAME || item.avatar?.kind === "mystery";
  const avatar = mystery ? { kind: "mystery" as const } : item.avatar;
  const artist = item.kind === "midi" ? item.artist : "YouTube";
  return (
    <div className="intro-screen" role="status" aria-live="polite">
      <div className="intro-band">
        <p className="intro-title">{item.title}</p>
        <p className="intro-artist">{artist}</p>
        <p className="intro-strip">
          <span>ส่งไมค์ให้กับ</span>
          <strong>{mystery ? MYSTERY_NAME : name}</strong>
        </p>
      </div>
      <div className="intro-avatar">
        {/* Rays turn around the singer, not the screen. */}
        <span className="intro-rays" aria-hidden="true" />
        <span className="intro-burst" aria-hidden="true" />
        {avatar?.kind === "character" ? (
          <div className="intro-character" dangerouslySetInnerHTML={{ __html: characterSvg(avatar.look, "full") }} />
        ) : (
          <AvatarBadge avatar={avatar} name={name} size={260} />
        )}
      </div>
      <div className="intro-timer" aria-hidden="true">
        <i style={{ animationDuration: `${INTRO_MS}ms` }} />
      </div>
    </div>
  );
}
