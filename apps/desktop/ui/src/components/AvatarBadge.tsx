import { presetById, type Avatar } from "../avatars";
import { chibiSvg, mysterySvg } from "../chibi";

/** A singer's round avatar: their preset animal, their photo, or the black "?" when unnamed. */
export function AvatarBadge(props: { avatar?: Avatar | null; name?: string; size?: number; className?: string }) {
  const size = props.size ?? 40;
  const style = { width: size, height: size, fontSize: Math.round(size * 0.56) };
  const avatar = props.avatar;
  const className = `avatar-badge${props.className ? ` ${props.className}` : ""}`;
  if (avatar?.kind === "photo") {
    return (
      <span className={className} style={style} aria-hidden="true">
        <img src={avatar.data} alt="" />
      </span>
    );
  }
  if (avatar?.kind === "character") {
    // Only whitelisted part names reach the SVG (parseChibi), so it is safe to inline.
    return (
      <span
        className={`${className} is-character`}
        style={style}
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: chibiSvg(avatar.look, "head") }}
      />
    );
  }
  if (avatar?.kind === "mystery") {
    return (
      <span className={`${className} is-mystery`} style={style} aria-hidden="true" dangerouslySetInnerHTML={{ __html: mysterySvg("head") }} />
    );
  }
  const preset = avatar?.kind === "preset" ? presetById(avatar.id) : undefined;
  if (preset) {
    return (
      <span className={className} style={{ ...style, background: preset.color }} aria-hidden="true">
        {preset.emoji}
      </span>
    );
  }
  const initial = props.name?.trim().charAt(0) || "♪";
  return (
    <span className={`${className} is-initial`} style={style} aria-hidden="true">
      {initial}
    </span>
  );
}
