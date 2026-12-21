import type { QueueItem } from "../useQueue";
import { MYSTERY_NAME } from "../avatars";
import { AvatarBadge } from "./AvatarBadge";
import { characterSvg } from "../character";

const POSES = ["wave", "cheer", "sing", "dance", "point", "jump"] as const;

/** A pose per request, the same in the app and on the TV window (both draw the same item). */
function introPose(item: QueueItem) {
  const key = item.requestId ?? item.localId ?? item.title;
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return POSES[Math.abs(hash) % POSES.length];
}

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
          <div
            className={`intro-character pose-${introPose(item)}`}
            dangerouslySetInnerHTML={{ __html: characterSvg(avatar.look, "full") }}
          />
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
