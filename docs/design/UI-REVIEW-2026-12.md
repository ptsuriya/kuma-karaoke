# KUMA Karaoke UI review (December 2026)

Scope: the desktop host app (`apps/desktop/ui`) and the guest phone app (`apps/user-panel`), reviewed against the
three installed design skills. The review is read-only: no app code was changed. Every contrast figure below was
computed with the WCAG formula used in `theme.ts` (`contrast()`).

The brand stays as it is: cream paper, bark outlines, hard offset shadows, honey and gold. The recommendations adapt
that brand. They do not replace it.

## 1. What the skills say that matters here

### ui-ux-pro-max (`~/.claude/skills/ui-ux-pro-max`, rules in `references/quick-reference.md`)
- The rules are ranked by priority: Accessibility, then Touch and interaction, then Performance, Style, Layout,
  Type and colour, Motion, Forms, Navigation. P0 below follows that order.
- `color-contrast` / `color-accessible-pairs`: 4.5:1 for normal text, 3:1 for large text and non-text UI (focus
  rings, control edges, meaningful icons).
- `touch-target-size` (44×44 on touch, extend the hit area if the icon is smaller) and `touch-spacing` (at least
  8px between targets). For pointer-driven web UI, `web-target-size` sets 24×24 CSS px as the floor.
- `color-not-only`, `focus-states` (visible 2–4px rings), `form-labels`, `heading-hierarchy`, `aria-labels`.
- `color-semantic` / token-driven theming: no raw hex in components, so that themes really switch everything.
- `excessive-motion` (1–2 animated elements per view), `motion-meaning`, `reduced-motion`.
- `line-height` 1.5–1.75 for body text, `truncation-strategy` (prefer wrapping over truncation), `number-tabular`.
- `destructive-emphasis` and `confirmation-dialogs` for delete actions, `success-feedback` and `error-clarity`.
- `references/pro-rules.md` is scoped to native apps, so the rule IDs cited below come from `quick-reference.md`.

### frontend-design (`~/.claude/skills/frontend-design/SKILL.md`): the skill that covers "AI slop"
There is no "unslop" skill installed. frontend-design is the one that addresses generic AI-generated UI directly. It
lists five traits that read as templated defaults:
1. A warm cream background (near #F4F1EA) with a terracotta or clay accent (near #D97757).
2. A near-black background with a single bright accent.
3. A broadsheet layout with hairline rules.
4. The SaaS-card kit: identical rounded cards, one radius everywhere, the same soft grey shadow, gradient washes.
5. Template chrome: tracked-out ALL-CAPS eyebrow labels, meta strings joined with middle dots (A · B · C), and similar.

Other points: spend boldness in one place, single orchestrated motion over scattered loops, copy in the user's
words with one name per action, and the client's existing direction wins.

How that applies to KUMA:
- The desktop palette (`--cream #FDF6EC`, `--terra #C86858`) sits close to trait 1. The bark outlines, hard offset
  shadows, honey-drip stage and Kanit (not a serif) are what make it distinct, so keep it and lean on those.
- The guest phone app's dark mode is trait 2 (`#120d10` with a single `#ffb06b` accent). Its glass panels, 1px
  hairlines, blur, soft `rgba` shadows and gradient CTA are trait 4. It looks like a different product from the TV.
- Trait 5 appears in both apps: `.brand` is uppercase with 0.1–0.12em tracking, and middle-dot meta strings are used
  throughout (`artist · คีย์ X`, `artist · id`, `เจอในเนื้อร้อง · N เพลง`). `.logo-sub` "KARAOKE" at 0.62em is part
  of the logo, so it can stay.

### web-design-guidelines (`~/.claude/skills/web-design-guidelines/SKILL.md`)
- This skill holds no rules locally. It is a 1.2 KB wrapper that fetches Vercel's Web Interface Guidelines from
  GitHub at review time. Per the brief, nothing was fetched, so no finding below is attributed to it. To use it, run
  the skill with network access against `apps/user-panel/src/App.tsx` and `apps/desktop/ui/src/App.css` as a
  follow-up pass.

## 2. What already works (keep)

- **One token system with derived themes.** `theme.ts` writes eight palette colours into the App.css variables, and
  `readable()` already enforces contrast for the custom and logo palettes. This is the right base. P0-1 extends it.
- **Lyric rendering.** The lyrics use cream fill, a 0.15em bark stroke with `paint-order: stroke fill`, and size
  `clamp(28px, min(5.4cqw, 10.5cqh), 128px)`, which is about 103px on a 1080p TV. The per-segment wipe has no
  smoothing lag. The `clip-path` inset of -0.7em keeps Thai upper and lower marks inside the wipe.
- **Readable host text.** `--clay` muted text is 6.96:1 on cream and 7.47:1 on white. Primary text (bark on cream)
  is 16.6:1.
- **Idle screen layout.** The large QR, `min(30cqw, 46cqh)` (about 31cm on a 55" TV), can be scanned from 2–3m. The
  idle screen also shows the next three songs and the join code at 1.6em.
- **Reduced motion.** It is handled globally on the desktop (App.css near line 939) and for the aquarium on the phone.
- **Tabular figures** for key, tempo, volume and time.
- **Host touch sizing.** `--tap: 48px` and 52px search fields in the host console.
- **QuickSearch semantics.** It uses `aria-activedescendant` and `role="listbox"`, with 3 results per page plus a
  YouTube row. That suits the TV well.
- **Guest phone form.** The request form comes first and has visible labels. Inputs use 16px text, so iOS does not
  zoom. Status uses `role="status"`/`alert`, and there is an offline banner.

## 3. Recommendations

Note for implementers: App.css redefines some selectors later in the file (`.quick`, `.quick-main`,
`.quick-results li`, `.quick-results strong/small`, `.quick-hint`, `.set-card`). Edit the **last** occurrence, or
merge them into one, or your change will be overridden.

### P0: hurts the event

**P0-1. Make every preset pass contrast, including the New Year theme.** `apps/desktop/ui/src/theme.ts`, `paletteToTokens`.
The presets skip `readable()`, so the derived tokens are never checked. Measured values:

| Theme | `--amber-deep` on `--honey` | `--amber` used as text on white |
|---|---|---|
| newyear | 3.95:1 | 2.49:1 |
| sakura | 5.70:1 | 3.93:1 |
| kuma | 4.95:1 | 3.44:1 |

`--amber-deep` is the text colour for `.toast-warn`, `.chip-warn`, `.local-head`, `.yt-status-warning` and
`.is-next .q-num`. Fixes:
- `"--amber-deep": readable(darken(p.primary, 0.28), mix(p.bg, p.accent, 0.28), 4.5)`
- `"--clay": readable(p.muted, mix(p.bg, "#FFFFFF", 0.85), 4.5)`
- In `fromFourColours`, apply the same `readable(..., 4.5)` to `muted`.

Rule: `color-accessible-pairs`.

**P0-2. Make the sung lyric colour stand out from the unsung colour.** `theme.ts` presets (`accent` feeds `--gold`
and `--sung`), with `.seg::after` in App.css. Sung (gold) against unsung (cream) is only 1.34–2.09:1 across all
presets (kuma 1.52, newyear 1.34, ocean 1.35). From across a room, the wipe is visible almost only through hue.

Add a separate `sung` palette field, so chips and badges keep the light accent, and point `.seg::after` at `var(--sung)`.
Candidates, measured against unsung and against the stage:

| Theme | Sung colour | vs unsung | vs stage |
|---|---|---|---|
| kuma | `#F08C1A` | 2.31:1 | 7.18:1 |
| newyear | `#FF8A3D` | 2.18:1 | 7.51:1 |
| christmas | `#FF6B5A` | 2.65:1 | 5.12:1 |
| ocean | `#1FB5D6` | 2.30:1 | 6.28:1 |
| sakura | `#F2649A` | 2.78:1 | 5.04:1 |
| neon | `#E040FB` | 3.03:1 | 5.87:1 |

No light, saturated warm hue reaches 3:1 against a near-white fill. A luminance step of about 2.2:1 or more, plus the
hue shift, is the practical ceiling, and it is a large improvement on 1.3–1.5:1. Keep the bark stroke.
Rules: `color-not-only` and non-text contrast. Check it on the real TV from the back of the room.

**P0-3. Bundle the Thai font.** `--font-ui` and `--font-lyric` in App.css start with "Kanit", but no `@font-face`,
fontsource package or `<link>` loads it. Kanit is installed on this Mac in `~/Library/Fonts`. If the event Mac mini
does not have it, the TV falls back to Thonburi or Sukhumvit Set. Weight 800/900 then becomes synthetic bold, and
the 0.15em stroke and line heights were tuned for Kanit.

Fix: add Kanit 400/600/800 as local woff2 files (OFL licence) under `apps/desktop/ui/src/assets/fonts`, declare
them with `font-display: swap`, and record the licence in `docs/LICENSES.md`. Do not use a CDN, because the venue
may be offline. Rules: `font-loading`, `consistency`. Until it is bundled, check that the Mac mini has Kanit
installed.

**P0-4. Raise TV text floors.** The values below are engineering judgment for viewing from 3–4m on a 1080p TV
(about 0.63mm per CSS px on a 55" screen). None of the three skills covers 10-foot UI. Changes in App.css:

| Selector | Now | Proposed |
|---|---|---|
| `.stage-upnext-label` | 12px fixed | `clamp(14px, 1.1cqw, 22px)` |
| `.stage-upnext-text strong` | max 20px | `clamp(16px, 1.7cqw, 32px)` |
| `.stage-upnext-text small` | max 16px | `clamp(14px, 1.3cqw, 24px)` |
| `.np-text strong` | max 30px | `clamp(20px, 2.4cqw, 44px)` |
| `.np-text small` | max 20px | `clamp(15px, 1.6cqw, 28px)` |
| `.stage-join-text small` | floor 11px | floor 14px, max 22px |
| `.stage-join-qr svg` | max 150px (about 9.5cm, scannable from about 1m) | max 220px |
| `.countdown` | floor 10px | floor 14px |

The `.countdown` dots are the "get ready" cue. Their 45%-alpha ring on the dark stage should go to 70%.
Also raise the floor of `.title-intro-kicker`'s letter-spaced label. Rule: `readable-font-size`.

**P0-5. Make QuickSearch readable on the TV.** QuickSearch is drawn over the stage while the host looks at the TV,
but the "Compact quick search" block at the end of App.css shrinks it to 15–18px titles, 12px sub-lines and 12px
hints. Only 3 rows are shown, so there is room. Changes:
- `.quick-results strong` to `clamp(18px, 1.6vw, 28px)`
- `.quick-results small` to `clamp(14px, 1.1vw, 20px)`
- `.quick-results li` to `min-height: 56px`
- `.quick-hint` to 14px
- `.quick-pager button` to `min-height: 36px`

Keep `width: min(900px, …)` so it does not cover the lyrics. Rule: `readable-font-size`.

**P0-6. Space and separate the admin and guest action buttons.** `.admin-actions` has no CSS anywhere. It is used in
`user-panel/src/admin/AdminApp.tsx:49`, `App.tsx:168` and `admin/SettingsPanel.tsx:125`. JSX drops the whitespace
between the buttons, so ลบ (delete), เลื่อนขึ้น (move up) and เลื่อนลง (move down) touch each other with 0 gap on a
phone. ลบ uses `window.confirm`, but it looks the same as the move buttons. Fixes:
- `.admin-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }`
- Give the buttons `min-height: 44px`.
- Style ลบ with `--danger` text and border, and move it to the end of the row, away from the move buttons.

Rules: `touch-spacing`, `destructive-emphasis`.

**P0-7. Fix the pitch control, which sits inside a `<label>`.** In `user-panel/src/App.tsx:524`,
`<label className="field pitch-field">` wraps the two `.btn-step` buttons. A label activates its first labelable
descendant, so tapping the text "คีย์ (Pitch)" can fire "ลดคีย์" (key down). Verify this on a phone. Fix: use
`<div role="group" aria-labelledby="pitch-label">` with an id on the span, or a `fieldset`/`legend`. While you are
there, change the label to "คีย์" with the hint "ปรับเสียงสูง-ต่ำ" (adjust higher or lower), because "(Pitch)" is
jargon. Rule: `form-labels`.

**P0-8. Fix phone touch targets and focus.** `apps/user-panel/src/index.css`:
- `.search-clear`, `.theme-toggle` and `.setting-range` are 36px. Make them 44px.
- `.input:focus` uses `outline: none` with a 12%-alpha ring, which is invisible. Use
  `box-shadow: 0 0 0 3px var(--accent)`.
- `.btn-primary`, `.btn-secondary`, `.chip`, `.search-result` and `.btn-step` have no `:focus-visible` style. Add
  `:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }` globally.

On the desktop, the gold focus ring `input:focus { box-shadow: 0 0 0 3px var(--gold) }` is only 1.63:1 against
white. Use `--amber-deep`, which is 5.7:1, or a gold ring with a 2px bark outline. Rules: `touch-target-size`,
`focus-states`, `focus-appearance`.

**P0-9. Make the "เนื้อร้อง" badge self-explanatory.** The user asked what this badge means. It is shown in
`SongSearch.tsx:751` and `QuickSearch.tsx:254` when the match came from the lyrics rather than the title. Change
the badge to "ตรงท่อนร้อง" (matches a lyric line) and show the matched line itself as the sub-line, with the query
highlighted, in place of `artist · id`. Change the heading `เจอในเนื้อร้อง · N เพลง` to "เจอคำนี้ในท่อนร้อง (N เพลง)"
(found this word in a lyric line). Rule: frontend-design writing ("name things by what users understand"),
`color-not-only`.

**P0-10. Fix Thai mark clipping.** `.np-text strong` (line-height 1.3, `overflow: hidden`, ellipsis),
`.song-row .song-main strong` (1.4 with line-clamp), `.stage-join-text` (1.15) and `.tp-key-value` (1.05) can clip
the upper marks on นี้, ที่, น้ำ and ปี่. Set `line-height: 1.5` on any Thai text that has `overflow: hidden`, or add
`padding-block: 0.1em`, and test with those words. On the phone, `h1` at 1.1 and `.tag` at 1.0 are crowding problems,
not clipping: set `h1` to 1.3 and `.tag` to 1.4 with `padding: 3px 10px`. Rule: `line-height`.

### P1: polish

**P1-1. Make theme sync reach every guest colour.** The coordinator note said "ธีมสีจอ sync มือถือ" (the screen's
theme colours should sync to phones). Under `:root[data-synced]`, these stay hardcoded:
- `.btn-primary` keeps the gradient `#ffbf7a→#ff9e5c` with `#2a1608` text, so the main CTA stays orange in every theme.
- `.tag-*`, `.status-pill.*` and `.offline-banner` use raw rgba values.
- `.input:focus` uses `rgba(255,176,107,…)`.

Replace them with tokens: `--cta-bg: var(--accent)`, `--cta-ink`, and `color-mix(in srgb, var(--t-warn) 16%,
transparent)` for the tints. In light synced mode, `--accent: color-mix(primary 80%, black)` gives 3.79:1 for
newyear on white. Pass it through a `readable()` step on the host before sending. Rule: `color-semantic`.

**P1-2. Bring the KUMA look to the phone.** In both light and dark modes:
- Panels: replace the 1px `--line` border, blur and soft shadow with `border: 2px solid var(--text)` (at 85% in
  dark mode) and `box-shadow: 4px 4px 0 var(--accent)`.
- Buttons: use pill buttons that press in (`translate(2px, 2px)`, shadow to 0).
- Font: load the same Kanit subset (400/700) and use it in place of the unloaded Noto Sans Thai.
- Dark mode: base it on the bark stage (`#2A1010`) in place of a generic near-black.

This removes frontend-design traits 2 and 4 and makes the phone look like the TV. Rules: `consistency`,
`dark-mode-pairing`.

**P1-3. Make copy consistent on the phone** (`user-panel/src/App.tsx`):
- Pending is "รอคิว" and Queued is "อยู่ในคิว", which read as the same thing. Change Pending to "รอโฮสต์รับ" (waiting
  for the host to accept).
- Change Failed "ล้มเหลว" to "เปิดเพลงไม่ได้" (could not play the song) and add the next step.
- Change the button "ส่งคำขอ" to "ขอเพลงนี้" (request this song). The success notice should then say "ขอเพลงแล้ว"
  (song requested), so the action keeps one name.
- Change the footer "อัปเดตอัตโนมัติทุก 3 วินาที" (updates every 3 seconds) to a last-updated time, or remove it.
- The `h1` says "คิวเพลง" (song queue), but the page's job is requesting. Use "ขอเพลง" (request a song) as the h1.

Rules: frontend-design writing, `error-recovery`.

**P1-4. Fix phone headings.** The panel titles (`<p className="panel-label">`: ขอเพลง, เพลงของฉัน, กำลังเล่น,
คิวถัดไป) are paragraphs. Make them `<h2>` with the same class. Rule: `heading-hierarchy`.

**P1-5. Raise sub-AA text and control sizes in the host console.**
- `--faint` is 2.8:1 on cream. It is used for `.yt-counter`, `.tp-key.is-off b` and placeholders. Use `--clay`
  (6.96:1) for the information-carrying uses and keep `--faint` for placeholders only.
- `.mixer-source-switch small` uses `--amber` at 3.44:1. Change it to `--amber-deep`.
- `.eq-bypass.is-on` (white on terra) is 3.77:1. Use bark text on it.

The console is driven by mouse, so the 24px floor applies (`web-target-size`). `.q-tempo button` at 24px is exactly
the floor and `.q-key`/`.q-actions` buttons are 30px. Make them all 32px and give `.q-actions` a 4px gap, because
remove sits next to move. Rules: `color-contrast`, `web-target-size`.

**P1-6. Reduce idle motion.** The idle screen runs up to 8 infinite loops at once: `letter-wave`, `sticker-wobble`,
`hint-glow`, rising notes, sparkles, three drifting blobs, and snow in the Christmas theme. Keep the letter-drop
intro, the notes and snow as ambient texture, and one slow wobble on the banner. Stop `letter-wave` after 3 cycles
(`animation-iteration-count: 3`) and drop `hint-glow`. The QR card should be the still focal point. Rules:
`excessive-motion`, frontend-design "a single orchestrated moment".

**P1-7. Make the up-next card distinct from the now-playing card.** Both are identical cream cards with amber
shadows. Give `.stage-upnext` a quieter style (`--honey` background, `--shadow-sm`) so the eye reads now-playing
first. Rule: `visual-hierarchy`.

### P2: nice to have

- **P2-1. Remove template chrome.** Drop `text-transform: uppercase` and tracking from `.brand` in both apps and use
  "KUMA Karaoke" in normal case. Replace middle-dot meta strings with two styled spans (for example, the artist in
  `--clay` and the key as a small chip). This is frontend-design trait 5.
- **P2-2. Use a radius scale instead of one radius everywhere.** The UI uses 14/16/20/22/24/26/28px. Use three steps:
  12px for controls, 20px for cards, 28px for stage stickers. Rule: `elevation-consistent`.
- **P2-3. Make cover-art initials a little warmer.** `hsl(var(--cover-hue) 78% 80%)` gives every song the same
  pastel tone, so vary the lightness by 74–84%.
- **P2-4. Live-announce the guest's queue position.** Put `queue-position` in an `aria-live="polite"` region
  ("เพลงถัดไปเป็นของคุณ", your song is next), and add a short vibration (`navigator.vibrate(80)`) when it becomes 1.
  Rule: `contextual-live-badge-updates`.
- **P2-5. Run the web-design-guidelines skill online** against both apps as a second-opinion pass.

## 4. Suggested order of work

These are phases, each with a done-when condition. No durations are given.

1. **Theme tokens** (P0-1, P0-2, P1-5 colours). Done when a small test asserts that every preset reaches ≥4.5:1 for
   `--clay`/`--amber-deep` on their surfaces and ≥2.2:1 for sung against unsung.
2. **Font bundling** (P0-3). Done when the stage renders in Kanit 800 on a Mac with Kanit uninstalled, with the
   network off.
3. **TV readability** (P0-4, P0-5, P0-10, P1-7). Done when, viewed on the real TV from the back of the room, the
   now-playing card, up-next card, countdown and QuickSearch rows can all be read, and the corner QR scans from 2m.
4. **Phone safety** (P0-6, P0-7, P0-8). Done when every guest and admin control is ≥44px with ≥8px gaps, tapping the
   "คีย์" label changes nothing, and Tab focus is visible on every control in both themes.
5. **Copy** (P0-9, P1-3, P1-4). Done when a first-time guest can request a song and read its status without asking,
   and the host can explain the "ตรงท่อนร้อง" badge from the screen alone.
6. **Guest theming and brand** (P1-1, P1-2). Done when switching the host theme to ปีใหม่ (New Year) changes the
   phone's CTA, tags and focus ring, and the phone looks like the TV.
7. **Polish** (P1-6, P2). Done when the idle screen has one still focal point (the QR) and the radius scale has
   three values.
