# KUMA Karaoke: Web Interface Guidelines pass (December 2026)

Rules come from the `web-design-guidelines` skill, which fetches the Vercel Web Interface Guidelines from
`https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/main/command.md`. They were fetched on 2026-12-21.
This review leaves out everything already in `UI-REVIEW-2026-12.md`. It was checked against the current code, including
the "readability and KUMA look pass" blocks at the end of `App.css` and `index.css`. Findings are ordered by impact on
a live event, and each one gives the location, the rule in brackets, the issue, and the fix after →.

**Items from the earlier review that are still open in the code:**
- P1-4: the guest `apps/user-panel/src/App.tsx` still renders `<p className="panel-label">` at lines 89, 97, 400, 620,
  662 and 742. Only `AdminApp.tsx` was converted to `<h2>`. The new `h2.panel-label` rule in `index.css:913` has no
  effect on the guest page.
- P1-3: the copy at `App.tsx:348` ("ส่งคำขอแล้ว"), `:559` ("ส่งคำขอ"), `:714` (h1 "คิวเพลง") and `:759` (footer "ทุก 3
  วินาที") is unchanged. The `.status-hint` class added in `index.css:914` is never rendered.

## P0: can break a song or a guest's turn

apps/desktop/ui/src/components/QuickSearch.tsx:163-166 - [destructive actions need confirmation] Shift/Ctrl+Enter calls `onPlay` directly, which goes to `play()` (`App.tsx:1516` → `App.tsx:354`, which has no guard). The song someone is singing stops with no warning. `SongSearch.tsx:638-641` asks first through `requestPlay`/`pendingPlay`, but this path does not → when a song is playing, show the same "หยุดเพลงที่กำลังร้อง?" confirm, or make Shift+Enter reserve the song as the next one.

apps/user-panel/src/App.tsx:180-182 - [destructive actions need confirmation or undo] "จบเพลง" ends the guest's own song with one tap, and it sits beside "พัก" and "ปิดทำนองนำ" with the same look → confirm first (or give a 5 s undo), add `btn-danger`, and move it to the end of the row (the `.admin-actions .btn-danger` style already exists).

apps/user-panel/src/App.tsx:187-191 - [destructive actions need confirmation or undo] "ยกเลิก" withdraws the request at once. After that the guest's place in the queue is lost → show an undo toast for about 5 s before sending, or confirm first.

apps/user-panel/src/App.tsx:558 - [submit button stays enabled until the request starts; errors inline next to fields] `disabled={!canSubmit}` keeps the button greyed out until the form is valid, so the messages at 368-374 ("กรุณาใส่ชื่อผู้ร้อง", "กรุณาเลือกเพลง…") can never appear. A guest who left the name empty sees a dead button and no reason. → use `disabled={submitting}` only, so the existing validation runs. Show the name error under the name field with `aria-invalid` and `aria-describedby`, and focus the first invalid field.

apps/user-panel/src/App.tsx:398-567 - [forms] The request flow is not a `<form>`, so pressing Enter or "Go" on the phone keyboard does nothing → wrap it in `<form onSubmit>` and make the button `type="submit"`. In the search field, Enter should run the YouTube search when there are no library results.

apps/user-panel/public/yt-stage.html:11 - [critical fonts loaded] The Chrome YouTube overlay (`CHROME_STAGE_URL` in `chromeStage.ts:14`) names "Prompt" and "Kanit" but loads neither. `chromeStage.ts` does not inject them either, so the TV shows a fallback face when clips play through Chrome → add `@font-face` for Kanit 400/700/800 with `font-display: swap`, served from `/guest/` (copy the files into `public/fonts/`) so they stay reachable when the venue is offline.

apps/user-panel/public/yt-stage.html:19-27 - [content handling / readable TV text] The P0-4 and P0-10 TV fixes never reached this page:
- `.label` is a fixed 13px.
- `#join small` has an 11px floor.
- `.text small` has a 12px floor.
- The QR card is capped at 150px.
- `.text` uses `line-height: 1.35` with `overflow: hidden`, which clips นี้ and ที่.

→ copy the values from the end of `App.css`: label `clamp(14px, 1.1vw, 22px)`, small floor 14px, strong `clamp(20px, 2.4vw, 44px)`, QR up to 220px, `line-height: 1.5`.

apps/user-panel/public/yt-stage.html:23 - [content handling] `#next` sits at `bottom: 3vh; right: 2vw` over the bottom third of the frame, where karaoke clips burn in their lyrics. The `#now` card covers the top-left the whole time → move the "ต่อไป" card to the top-right under the QR, or show it only in the last 30 s of the clip. Hide `#now` after the first 10 s.

apps/desktop/ui/src/App.css:110 - [never `outline: none` without a focus replacement] `input:focus-visible { outline: none }` has specificity (0,1,1), so it beats the later `:focus-visible` ring at :1103. `.mixer-range:focus { box-shadow: none }` (:867) then beats the replacement ring at :1102. Result: the vocal-cut, reverb and chorus sliders show no focus at all → scope :110 to text inputs (`input:not([type=range]):not([type=checkbox]):focus-visible`), or add `.mixer-range:focus-visible { outline: 3px solid var(--amber-deep); outline-offset: 2px; }`.

apps/desktop/ui/src/components/Transport.tsx:22 - [error/disabled messages include the next step] The reason the key control is disabled (`pitchNote`, for example why a YouTube clip cannot change key) lives only in `title` on the group. It shows only after a mouse hover, never on keyboard focus or at a glance. This is what makes "youtube ยังปรับ key ไม่ได้" look like a bug → when `.is-off`, render the note as visible `<small>` text under the control and point `aria-describedby` at it. Same at `:64` for tempo.

## P1: accessibility and interaction gaps

apps/user-panel/src/admin/SettingsPanel.tsx:74 - [icon-only buttons need `aria-label`] The Stepper "−" has no label, so a screen reader reads "minus" without saying which setting → `aria-label={`ลด${props.label}`}`. Same at `:78` (`เพิ่ม${props.label}`). Add `aria-live="polite"` to the value at `:77`.

apps/desktop/ui/src/components/QuickSearch.tsx:268 - [icon-only buttons need `aria-label`] The pager "◀" has no label → `aria-label="หน้าก่อน"`. Same at `:274` → `aria-label="หน้าถัดไป"`.

apps/desktop/ui/src/components/QueuePanel.tsx:268-276 - [destructive actions need an undo window] ✕ removes a guest's request at once. It is a 30px target, two pixels from "เลื่อนขึ้น" → remove, then show a toast "ลบ “ชื่อเพลง” แล้ว · เลิกทำ" for about 6 s that restores the item at its index.

apps/desktop/ui/src/components/QueuePanel.tsx:115-117 - [drag gestures need a click and keyboard alternative] Reordering is mouse-drag only (`pointerType !== "mouse"` returns early). The only alternative is "move to top", with no one-step move and no keyboard path. A touchscreen host cannot reorder at all → add Alt+↑/↓ on a focused row (make the row focusable with `tabIndex={0}`), or add up and down step buttons next to the to-top button.

apps/desktop/ui/src/components/SongSearch.tsx:814-835 - [overlays: focus management] The "เล่นทันที?" confirm has no `role="alertdialog"` or `aria-modal`. Focus stays on the play button behind it, and there is no Esc handler. Because the focus target is a `BUTTON`, the global shortcut handler (`App.tsx:1270-1290`) still runs: Esc exits fullscreen, N skips the song and Space pauses, all while the dialog is open → add `role="alertdialog" aria-modal="true" aria-labelledby`, focus "ยกเลิก" when it opens, close on Esc with `stopPropagation`, return focus to the trigger, and skip global shortcuts while a dialog is open.

apps/desktop/ui/src/components/SettingsPanel.tsx:224-226 - [destructive actions need confirmation] "สร้างรอบ" with a room already open makes a new join code and clears the admin PIN (`useHostSync.ts:217-235`). Every QR code in the room and every logged-in admin phone stops working → when `sync.config.joinCode` is set, confirm with "รหัสห้องจะเปลี่ยน แขกต้องสแกน QR ใหม่ และ PIN ผู้ดูแลจะถูกล้าง".

apps/desktop/ui/src/components/SongSearch.tsx:368 - [dates/times via `Intl.DateTimeFormat`] "โควต้าจะกลับมาราว 15:00 น." is hardcoded. The quota resets at midnight Pacific, which is 14:00 Bangkok time while the US is on daylight time (March to November) → work out the next Pacific midnight and format it with `Intl.DateTimeFormat("th-TH", { hour: "2-digit", minute: "2-digit" })`. `pacificDate()` already uses `Intl`.

apps/desktop/ui/src/components/SettingsPanel.tsx:257-300 - [labels: one control per label] A single `<label>` wraps the PIN input, two buttons, a note with the full admin URL, and the QR code. Clicking the QR focuses the input, and the input's accessible name becomes the whole paragraph, URL included → use a `<div>` with `<label htmlFor="admin-pin">` on the title only. The same pattern is at `:117-132` (API key plus the แสดง button), `:237-256` (limit plus บันทึก), `MixerPanel.tsx:226-250` (the range plus the `fx-value` button inside the label), and `user-panel/src/App.tsx:414-450` (the search input plus the clear button).

apps/desktop/ui/src/components/SettingsPanel.tsx:302 - [async updates need `aria-live`] `sync.status` ("กำลังสร้างรอบ...", "สร้างรอบแล้ว รหัส…", errors) appears silently in a plain `<p>` at the bottom of a long card, often off-screen → `role="status"`, and move it next to the buttons that cause it.

apps/desktop/ui/src/components/SettingsPanel.tsx:240-250 - [errors inline next to fields] The guest limit accepts "", 0 or 99. `Number("")` is 0, and บันทึก sends it without checking against `min`/`max` → clamp the value to 1–20, or disable บันทึก and show an inline error when it is out of range.

apps/desktop/ui/src/components/Transport.tsx:268-292 - [toggle buttons: a stable name with `aria-pressed`] The vocal button flips both its label ("ตัดเสียงร้อง" ↔ "ตัดเสียงร้องอยู่") and `aria-pressed`. A screen reader then hears "ปิดทำนองนำ, pressed", which can mean either state → keep one name and let `aria-pressed` carry the state, or drop `aria-pressed` and keep the label that changes. The same problem is at `:307-313` (เปิด/ปิดจอทีวี), `MixerPanel.tsx:556-565` (eq-bypass), `:608-616` (mixer-guide) and `:435-442`. In that last one, the visible "เงียบ/ดัง" also differs from the `aria-label` "ปิดเสียงช่อง N", so voice control cannot find the button.

apps/user-panel/src/Ambient.tsx:26-54 - [autoplay motion over 5 s needs a pause control] 15 bubbles and 4 notes loop forever behind the queue, and `prefers-reduced-motion` is the only way to stop them. The loop also drains phone battery during a long party → add a "หยุดภาพเคลื่อนไหว" toggle next to `ThemeToggle` (save it in localStorage, as the theme is), and pause the animation while `document.hidden`.

apps/user-panel/src/index.css:887 - [`touch-action: manipulation`; tap highlight set intentionally] Neither is set anywhere. Quick taps on the key +/− (`btn-step`) can trigger double-tap zoom on iOS, and the grey tap flash fights the KUMA press-in effect → `button, .chip, .search-result { touch-action: manipulation; -webkit-tap-highlight-color: transparent; }`, and add an `:active` translate for `.btn-secondary`, `.btn-step` and `.chip` like `.btn-primary` has.

apps/user-panel/src/index.css:268 - [long content: user-generated text] `.tag { white-space: nowrap }` holds "ร้องโดย {singer_name}" with names up to 60 characters (`App.tsx:410`). On a 320px phone the tag pushes past the card → `max-width: 100%; overflow: hidden; text-overflow: ellipsis;` on `.tag-singer`, or allow it to wrap.

apps/user-panel/src/index.css:662 - [long content] `.admin-toast { white-space: nowrap }` is centred with `translateX(-50%)`. Server error messages run off both edges of the screen → `white-space: normal; max-width: calc(100vw - 32px); text-align: center;`.

apps/user-panel/src/admin/AdminApp.tsx:164 - [error messages include the fix] "ส่งคำสั่งไม่สำเร็จ" gives no cause and no next step. The failure toast also never clears, because only the notice has a timeout (:157) → tell a stale queue version (409) apart from a 401 or a network error ("คิวเพิ่งเปลี่ยน ลองอีกครั้ง"), and clear the failure after about 4 s or on the next success.

apps/user-panel/src/admin/AdminApp.tsx:43-45 - [layout] `AdminRow` reuses `.queue-row`, a three-column grid (`28px 112px 1fr`, `index.css:205`), but renders only two children, with no cover art. The title and the three action buttons end up in the 112px (84px on small phones) cover column, so ลบ / เลื่อนขึ้น / เลื่อนลง wrap into a narrow stack → add `.admin-row { grid-template-columns: 28px minmax(0, 1fr); }`, or render the `CoverArt`.

apps/user-panel/src/admin/AdminApp.tsx:117 - [correct `autocomplete`] `autoComplete="one-time-code"` makes iOS offer SMS codes for a reusable PIN. The PIN is also shown in clear text at 24px with wide letter spacing, at a party → `type="password"`, keep `inputMode="numeric"`, and use `autoComplete="off"` with `name="admin-pin"`.

apps/user-panel/src/admin/SettingsPanel.tsx:237-249 - [form controls need labels; specific button labels] The banner input has only a placeholder as its label, and the button just says "ตั้ง". The phone caps the banner at 80 characters (`:234, :240`) but the desktop caps it at 60 (`desktop SettingsPanel.tsx:198`) → add a visually hidden `<label>` ("ข้อความบนจอทีวี"), rename the button to "ขึ้นจอ", and use one limit (60) in both apps.

apps/user-panel/src/admin/SettingsPanel.tsx:47-55 - [controlled inputs; interruptible interaction] The slider sends only on `pointerup`. On a phone, a drag that turns into a scroll fires `pointercancel`, and `onBlur` then throws the draft away, so the volume snaps back without a word → handle `onPointerCancel` the same way as `pointerup` (commit), or commit on `change` with a 200 ms debounce.

apps/user-panel/src/index.css:626-630 - [interactive states increase contrast] In light mode, the selected `.chip.is-on` (accent `#b85f14` on an 18% accent tint) is 3.55:1. That is lower than the resting chip (`--text` on white), so the chosen theme or EQ reads weaker than the others → text `var(--text)` with an accent border and a 3px accent underline, or a solid `var(--accent)` fill with white text (4.6:1).

apps/user-panel/index.html:6 - [`<meta name="theme-color">` matches the background] It is missing, so the iOS and Android browser chrome stays white above the bark-brown dark page → add `<meta name="theme-color" content="#fdf6ec" media="(prefers-color-scheme: light)">` and `content="#2a1010"` for dark, and update it in `applyHostColors` (`Ambient.tsx:104`) when the theme syncs from the TV.

## P2: polish

apps/user-panel/src/App.tsx:71 - [`translate="no"` on brand names and identifiers] Chrome's auto-translate on phones with an English UI turns song titles, artists, singer names, the room code and "KUMA Karaoke" into nonsense → add `translate="no"` on `.queue-title`, `.queue-artist`, `.tag-singer`, `.session-code` and `.brand` (lines 71-78, 101-108, 162-163, 713-715), and on the QR code text in `yt-stage.html:36`.

apps/user-panel/src/App.tsx:477 - [`…` not `...`; loading states end with `…`; curly quotes] Fix these together:
- `...` → `…` at `App.tsx:477, 481, 559, 718, 727` and `AdminApp.tsx:123, 178, 192`.
- Straight quotes → “ ” at `App.tsx:481` and `AdminApp.tsx:71, 224`.
- Placeholders should end with `…` at `App.tsx:429` and `SongSearch.tsx:272`.
- Use an en dash in ranges: "4–8" at `AdminApp.tsx:111` and desktop `SettingsPanel.tsx:258`, and "70%–130%" at desktop `SettingsPanel.tsx:18`.

apps/user-panel/src/App.tsx:464-477 - [handle empty states] A library search with no matches renders nothing. The muted "กำลังค้นหา..." disappears and only the YouTube button stays, so the guest cannot tell "no match" from "still loading" → when `!searching && results.length === 0`, show "ไม่พบในเครื่อง ลองค้นทั่ว YouTube ด้านล่าง". Wrap the result area in `aria-live="polite"` with a count.

apps/user-panel/src/App.tsx:404-431 - [inputs need `name`, correct `type`, `autocomplete`, spellcheck off on codes] Make these changes:
- Singer name: add `name="singer"`.
- Search field: add `type="search"`, `enterKeyHint="search"`, `autoCorrect="off"` and `spellCheck={false}`. iOS autocorrect rewrites Thai and English song titles.
- Join code (`:671`): add `name="join-code"` and `enterKeyHint="go"`.
- Desktop path and URL fields (`SettingsPanel.tsx:81, 100, 209, 217`): add `autoComplete="off"`, and `type="url"` on the two URL fields.

apps/desktop/ui/src/components/SongSearch.tsx:268 - [avoid duplicate controls] `type="search"` in WKWebView draws a native cancel ✕ next to the custom `.search-clear`. No `::-webkit-search-cancel-button` rule exists in `App.css` → add `.search-field .search::-webkit-search-cancel-button { -webkit-appearance: none; }`, then check it in the Tauri build.

apps/desktop/ui/src/components/SongSearch.tsx:440 - [large lists: virtualize] With an empty query, up to 200 `SongRow`s render, each with a `CoverArt`. App re-renders every 40 ms while a song plays, which the memo only partly blocks → add `.song-row { content-visibility: auto; contain-intrinsic-size: auto 64px; }`, or cap the empty-query list at 50 with "ดูทั้งหมด".

apps/desktop/ui/src/components/SongSearch.tsx:233 - [async updates need `aria-live`] The "จองแล้ว" live region is mounted together with its text, so VoiceOver often skips it → keep one empty `aria-live="polite"` span always mounted in `SongSearch` and write the text into it, as `linkAnnouncement` at `:704` already does.

apps/desktop/ui/src/components/SettingsPanel.tsx:161-173 - [semantic HTML before ARIA] `role="radiogroup"` with `role="radio"` buttons has no arrow-key movement or roving `tabIndex`, so it does not behave like the radio group it announces → use real `<input type="radio">` elements styled as the segmented control, or add ←/→ handling with `tabIndex={checked ? 0 : -1}`.

apps/desktop/ui/src/App.css:473 - [animate `transform`/`opacity` only] `.tp-progress div` transitions `width`, and the `.stage-progress` fill (`Stage.tsx:304`) sets `width` on every 40 ms tick, which forces layout → use `transform: scaleX(var(--p))` with `transform-origin: left` on a full-width bar.

apps/user-panel/src/index.css:2-3 - [critical fonts: preload, compact format] Kanit is shipped as TTF with no preload, so the Thai text reflows when the font arrives on a phone on venue Wi-Fi → convert to woff2 (about 40% smaller), add `<link rel="preload" as="font" type="font/woff2" crossorigin>` for Regular, and do the same in desktop `App.css:2-7`.

apps/user-panel/index.html:5 - [`<link rel="preconnect">` for asset domains] Every queue row loads thumbnails from YouTube (`youtubeThumbnail`), with a fresh DNS and TLS handshake on the first one → `<link rel="preconnect" href="https://i.ytimg.com">`. In `yt-stage.html`, preconnect to `https://www.youtube-nocookie.com` and `https://www.youtube.com`.

apps/desktop/ui/src/components/Transport.tsx:196 - [specific copy] "เลือกเพลงจากแผงด้านขวา" still shows when the side console is hidden (one-screen mode) → when `!props.sidebarOpen`, show "พิมพ์ชื่อเพลงเพื่อค้นบนจอ".

apps/desktop/ui/src/components/Stage.tsx:143 - [`<img>` needs width and height] The theme logo image has no dimensions, so the idle hero jumps when it decodes → add `width`/`height` attributes or an `aspect-ratio` in CSS. (The guest `.cover-art` and `.yt-result img` already get their size from CSS, so they pass.)
