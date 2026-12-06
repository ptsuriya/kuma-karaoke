# Design spec: unified search box + mixer panel (T-DSP3)

Status: design only, handed to a worker to implement under T-DSP3
(`docs/PLAN-event.md` Wave 5). No code here. This spec does not replace
`docs/specs/unified-search.md` (T-U1). It describes how T-DSP3 changes it,
and keeps every T-U1 behavior not listed under "Changes from T-U1".

Files the implementer is expected to touch:
`apps/desktop/ui/src/components/SongSearch.tsx` (split as described in §3),
new `apps/desktop/ui/src/components/MixerPanel.tsx` (+ small children),
`apps/desktop/ui/src/App.tsx` (nav, state lifting, wiring, settings-tab key
field), `apps/desktop/ui/src/components/NowPlayingView.tsx` (the 🎚 transport
button only), `apps/desktop/ui/src/App.css`.

---

## 0. Design constraints (why the layout looks the way it does)

1. **The audience sees this window.** In normal (non-fullscreen) mode the
   whole window goes to the TV/projector, so anything drawn over `.stage`
   covers lyrics. Nothing in this spec overlays the stage. Both features live
   in the existing right-hand `aside`.
2. **The operator is a non-technical host, often mid-song, a few metres from
   a big screen.** Targets are at least 48px, list text at least 18px, and
   every state has a plain Thai sentence. Legibility beats density.
3. **YouTube search costs quota.** `search.list` costs 100 units, about 100
   searches a day. That budget is shared with guests: the Laravel proxy
   (`docs/specs/youtube-proxy.md`) cuts guests off at 80 calls/day, which
   leaves the host about 20. No API reports how much quota is left. The UI
   must never pretend to know.
4. **The app re-renders every 40ms while a song plays.** Both new components
   must be memoized and own their transient UI state (see §3 notes).
5. **Keyboard shortcuts must keep working.** `Q` toggles the TV/QR overlay
   only while focus is *not* in an input. `Escape` always leaves fullscreen.
   So the search box must **not** auto-focus on load or after reserving a
   song, or `Q` silently stops working.
6. **The event machine is undecided (macOS WKWebView or Windows WebView2).**
   Don't rely on vertical `<input type="range">` styling, which differs
   between engines. The mixer uses horizontal rows with big step buttons.

---

## 1. Unified search box

### 1.1 What exists today (keep it)

`SongSearch.tsx` already has one input. It filters local songs on every
keystroke and searches YouTube on Enter or the "ค้นหาใน YouTube ด้วย"
button. The redesign keeps all of the following unchanged:

- local matching on a precomputed `normalize("${id} ${title} ${artist}")`
  key (strips spaces, `.`, `_`, `-`), via `useDeferredValue`
- the 200-result cap on local results
- hiding unplayable songs, plus the "ซ่อนเพลงที่เล่นไม่ได้ N เพลง" hint
- the broken-match fallback (matched but unplayable → search YouTube for
  this song instead), capped at 5
- the 2-character minimum for YouTube
- the ` คาราโอเกะ` suffix appended to the YouTube query
- the 10-minute in-memory `ytCache` keyed by the trimmed query
- the YouTube key stored in `localStorage["youtubeKey"]`
- the paste-a-link flow (`youtubeId()` parsing, reserve-by-link,
  optional title)
- the `memo` comparator that ignores `onPlay`/`onReserve` identity
- `reserve()` / `play()` / queue model shapes

### 1.2 Changes from T-U1

1. **The paste-link box merges into the search box.** If the text in the box
   parses with `youtubeId()`, the box is in **link mode**: no local
   filtering, no YouTube search, one "จองคลิปจากลิงก์นี้" row instead (§1.5,
   state G). The separate "หรือวางลิงก์" section is removed. This is what
   "ป้อนที่เดียว" means for links too, and it costs zero quota.
2. **The YouTube status bar becomes sticky.** A one-line status bar sits
   directly under the input and stays sticky with it. It shows the Enter
   hint, the spinner, the error, or the quota state. Today the YouTube hint
   sits below up to 200 local rows and is effectively invisible, so Enter
   looks like it does nothing.
3. **Local results collapse once YouTube results exist.** When the YouTube
   section has results, the local section shows only its top 6 rows plus a
   "ดูเพลงในเครื่องทั้งหมด (N)" expander, so YouTube results are on screen
   without scrolling. The panel does not auto-scroll.
4. **Optional, gated auto-search (the "long debounce").** YouTube searches
   automatically only when **all** of these hold:
   - local playable matches = 0
   - the trimmed query is at least 3 characters (code points)
   - the input has been idle for 1500ms
   - the query is not in `ytCache` (a cache hit shows instantly, for free)
   - not in link mode, not quota-exhausted, a key is set
   - this device's search count today is below the soft limit (§1.6)
   - this exact query has not already been auto-searched this session

   In every other case YouTube runs only on Enter or the button. A response
   for a query that no longer matches the input is discarded (keep a request
   sequence number). This is a deliberate change from T-U1's "Enter or button
   only". It mirrors the guest SPA, where YouTube is offered only when the
   local catalog has nothing.
5. **The API key field moves to the ⚙ ตั้งค่า tab.** Same localStorage key,
   same password-type input. The search panel shows only a state line when
   the key is missing (state H). Because `ytKey` lives inside `SongSearch`
   today and the ⚙ tab is rendered by `App.tsx`, the key state is lifted
   into `App` via the existing `useStored("youtubeKey")` helper and passed
   down to `SongSearch` as `ytKey`. State H's button calls
   `onOpenSettings()`, which sets `tab = "settings"` and focuses the key
   input through a ref owned by `App`.
6. **Quota-exceeded is its own state.** The implementer must read the 403
   body's `error.errors[0].reason` (expected `"quotaExceeded"`;
   `"dailyLimitExceeded"` is treated the same) and show the
   quota-exhausted state, not the generic error. Today the code keeps only
   `error.message` and discards the reason.
7. **▶ (play now) is demoted and confirmed.** While something is playing,
   ▶ replaces the current singer, so pressing it opens the existing
   `confirm-overlay` with "หยุดเพลงที่กำลังร้อง แล้วเล่นเพลงนี้ทันที?". When
   nothing is playing, ▶ plays immediately. "จอง" stays the primary action.

### 1.3 Layout (right-hand `aside`, "♪ เพลง" tab)

```
┌───────────────── aside (360–440px) ──────────────────┐
│ คิวเพลง [3]   (QueuePanel, unchanged position)        │
├──────────────────────────────────────────────────────┤
│ [ ♪ เพลง ] [ 🎚 เสียง ] [ ⚙ ตั้งค่า ]   ← nav, 3 cols   │
├──────────────────────────────────────────────────────┤  ┐
│ ┌──────────────────────────────────────────────┐     │  │ sticky
│ │ 🔍  พิมพ์ชื่อเพลง นักร้อง รหัส หรือวางลิงก์ YouTube ✕ │     │  │ header
│ └──────────────────────────────────────────────┘     │  │ (search-
│  ● YouTube: กด Enter เพื่อค้นหา “ดอกไม้” ใน YouTube     │  │  head)
├──────────────────────────────────────────────────────┤  ┘
│ เพลงในเครื่อง · 128 เพลง                              │ ← section head
│ ┃MIDI┃ ดอกไม้ให้คุณ                       [▶] [ จอง ] │
│ ┃    ┃ ศิลปิน · 012345                                │
│ ... (up to 200, or 6 + expander when YouTube shown)  │
│ ⌄ ดูเพลงในเครื่องทั้งหมด (128)                          │
│ ▸ พบแต่เล่นในเครื่องไม่ได้ (3)                           │ ← collapsed
│ ════════════════ YouTube ════════════════             │ ← separator
│ ┃ YT ┃ ดอกไม้ให้คุณ คาราโอเกะ               [ จอง ] │
│ ┃    ┃ ชื่อช่อง                                        │
└──────────────────────────────────────────────────────┘
```

Structure, top to bottom:

1. **Search head (sticky, `top: 0`).**
   - **Search field.** One input in a 56px-high container. A leading 🔍
     glyph (decorative, `aria-hidden`) and a trailing clear button (✕,
     48×48, visible only when the field has text, `aria-label="ล้างคำค้นหา"`).
     Font 20px. `type="search"`, `enterkeyhint="search"`,
     `aria-label="ค้นหาเพลง"`. **No submit button next to it**: the status
     bar below carries the action. This is the "one box" look.
   - **YouTube status bar.** One line, min-height 48px, the whole bar is a
     button when it offers an action (states B/C/F). It shows a small YT
     dot, the state text, and on the right the device counter (§1.6) in
     muted 14px.
2. **Local section.** Section head "เพลงในเครื่อง · N เพลง" (18px, muted
   text, MIDI-blue left rule). Result rows (§1.4). Then the cap hint, then
   the expander when collapsed, then the broken-matches disclosure (a
   `<details>`, closed by default, so it doesn't push YouTube results down).
3. **Separator.** A full-width rule with a centred pill label "YouTube" in
   YT-pink. It appears only when the YouTube section has something to show
   (spinner, results, no results, error). There is no empty YouTube box
   before any search.
4. **YouTube section.** Result rows, YT badge, only the "จอง" action. Head
   text: `YouTube · “query”` plus `(จากแคช)` when served from `ytCache`.

### 1.4 Result row

- Min-height 64px, padding 10px 0, separated by `--line`.
- Left: source badge as a 4px coloured left edge **plus** a text badge
  ("MIDI" / "YouTube", 12px bold, pill). Colour alone never carries meaning.
- Middle: title 18px/700, line-height 1.4, max 2 lines then ellipsis. Second
  line 15px muted: `ศิลปิน · รหัส` (MIDI) or `ชื่อช่อง` (YouTube).
- Right, MIDI rows: ▶ (48×48 icon button, secondary style,
  `aria-label="เล่นทันที {title}"`, `title="เล่นทันที"`), then **จอง**
  (min 72×48, primary). YouTube rows: **จอง** only.
- After reserving, the row's จอง button shows "✓ จองแล้ว" for 1.5s
  (success colour) and announces "จองแล้ว: {title}" through a polite live
  region. The query is **not** cleared, so the host can reserve several
  versions or several songs by the same artist. Focus stays on the button.
- Hover: row background `--surface-hover`. Keyboard focus ring:
  existing `--sung` outline.
- Disabled ▶ while `busy` (today's behaviour).

### 1.5 States and exact copy

`{q}` = trimmed query, `{n}` = count, `{t}` = song title.

| # | State | Trigger | Search head / status bar | Body |
|---|---|---|---|---|
| A | Empty | query empty | Placeholder: **พิมพ์ชื่อเพลง นักร้อง รหัส หรือวางลิงก์ YouTube**. Status bar: **พิมพ์แล้วเพลงในเครื่องจะขึ้นทันที · กด Enter เพื่อค้นใน YouTube** (muted, not a button) | Local head **เพลงในเครื่อง · {n} เพลง** plus first 200 playable songs (today's behaviour). Hidden-count hint below head: **ซ่อนเพลงที่เล่นไม่ได้ {n} เพลง** |
| B | Typing, local results | query ≥ 1 char, local ≥ 1 | Status bar (button, needs ≥ 2 chars): **กด Enter เพื่อค้นหา “{q}” ใน YouTube**. With 1 char: **พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นใน YouTube** (not a button) | Local rows. If 200 hit: **แสดง 200 เพลงแรก พิมพ์เพิ่มเพื่อให้แคบลง** |
| C | Typing, no local results | local = 0, not link mode | Status bar (button): **ไม่เจอในเครื่อง · กด Enter เพื่อค้นหา “{q}” ใน YouTube**. When auto-search is armed (§1.2 item 4), append a muted countdown-free hint: **(จะค้นให้อัตโนมัติเมื่อหยุดพิมพ์)** | Local empty line (20px, centred, muted): **ไม่พบ “{q}” ในเครื่อง**. Broken matches disclosure if any |
| D | YouTube pending | request in flight | Status bar: spinner + **กำลังค้นหาใน YouTube…** (not a button; Enter ignored while in flight) | Local rows stay live and keep filtering. Separator + 3 skeleton rows (shimmer disabled under `prefers-reduced-motion`) |
| E | YouTube results | ≥ 1 result | Status bar: **YouTube: พบ {n} คลิปสำหรับ “{q}”**, plus **· จากแคช** when cached. If the input has changed since, the bar returns to B/C copy for the new text and the old results stay, with their head showing the old `{q}` | Local collapses to 6 + expander **ดูเพลงในเครื่องทั้งหมด ({n})** / **ย่อเพลงในเครื่อง**. Separator, YouTube rows |
| E2 | Local results, YouTube empty | local ≥ 1, YouTube returned 0 | Status bar: **ไม่พบคลิปใน YouTube สำหรับ “{q}” · เลือกจากเพลงในเครื่องด้านล่างได้** | Local rows, **not** collapsed. No separator/YouTube section |
| F | No results (both) | local = 0 and YouTube returned 0 | Status bar: **ไม่พบคลิปใน YouTube สำหรับ “{q}”** | Centred empty card: title **ไม่พบเพลงนี้** / body **ลองพิมพ์ชื่อสั้นลง สะกดใหม่ หรือใช้ชื่อนักร้อง · ถ้ามีลิงก์ YouTube วางในช่องค้นหาได้เลย** |
| G | Link mode | `youtubeId(query)` succeeds | Status bar: **ตรวจพบลิงก์ YouTube · ไม่ใช้โควตาค้นหา** (success colour, not a button) | One card: badge YouTube, video id in muted text, a 48px input placeholder **ชื่อเพลง (ไม่ใส่ก็ได้)**, primary button **+ จองคลิปจากลิงก์นี้**. After reserving: the box clears, live region **จองแล้ว: {t}**. Text that looks like a URL but fails to parse: status **ลิงก์ YouTube ไม่ถูกต้อง** (warning colour) |
| H | No API key | YouTube needed, key empty | Status bar (button, switches to ⚙ tab and focuses the key field): **ยังไม่ได้ใส่ YouTube API key · แตะเพื่อไปที่ ⚙ ตั้งค่า** | Local results unaffected |
| I | Quota exhausted | 403 `quotaExceeded`/`dailyLimitExceeded` | Status bar (warning colour, not a button): **โควต้าค้นหาเต็มสำหรับวันนี้ ลองวางลิงก์ YouTube แทน** (same sentence as the guest proxy, so host and guests see identical wording). Second line, muted 14px: **เพลงในเครื่องยังค้นได้ตามปกติ · โควต้าจะกลับมาราว 15:00 น.** | Local unaffected. Cached YouTube queries still work and show state E. The flag persists in localStorage until the next midnight in `America/Los_Angeles` (when YouTube quota resets; 15:00 Thai time in December), computed by timezone rather than from the machine's local clock, so a restart doesn't retry blindly |
| J | Other error | network, invalid key, other 4xx/5xx | Status bar (warning): **ค้นหา YouTube ไม่ได้: {short reason}** plus a trailing text button **ลองอีกครั้ง**. Invalid key (`keyInvalid`/400): **YouTube API key ไม่ถูกต้อง · ตรวจที่ ⚙ ตั้งค่า** | Local unaffected |

Broken-match disclosure (inside local section, any state with matches):
summary **พบแต่เล่นในเครื่องไม่ได้ ({n})**. Each row has a secondary button
**หาใน YouTube แทน** (48px tall). This is an explicit click, so it may spend
quota; it sets the query to `"{title} {artist}"` and searches (today's
behaviour).

Play-now confirm (reuses `.confirm-overlay`): text
**หยุดเพลงที่กำลังร้อง แล้วเล่นเพลงนี้ทันที?** buttons **ยกเลิก** /
**เล่นทันที** (primary). The tip line under the text, muted:
**ถ้าแค่ต้องการต่อคิว ให้กด “จอง”**.

### 1.6 Device search counter (honest quota display)

- Count only this device's **real** (non-cache) `search.list` calls, in
  `localStorage["ytSearches:YYYY-MM-DD"]`, where the date is in US Pacific
  time so it rolls over with Google's quota (15:00 Thai time in December).
- Show at the right of the status bar, muted 14px:
  **วันนี้เครื่องนี้ค้นไป {n} ครั้ง**. Hidden when n = 0.
- At or above the soft limit (constant `HOST_SEARCH_SOFT_LIMIT = 15`,
  derived from the ~20 calls the proxy's 80-call cutover leaves the host),
  the counter turns warning-coloured and auto-search is turned off. Enter
  still works. Tooltip/`title`: **โควต้า YouTube ใช้ร่วมกับมือถือแขก
  ตัวเลขนี้นับเฉพาะเครื่องนี้**.
- Never show a progress bar, "remaining", or a percentage. No real
  remaining-quota number exists.

### 1.7 Keyboard

- `Enter`: search YouTube for `{q}` (states B/C), or reserve in link mode
  (G). Ignored while pending.
- `Escape` inside the field: clear the query first. If already empty, blur
  the field (so `Q` works again). The global Escape still leaves fullscreen.
  The implementer must make sure the search field's Escape doesn't also
  exit fullscreen in the same keypress (stop propagation only when it
  cleared text).
- `/` when focus is not in an input: focus the search field (like `Q`, it is
  ignored while typing).
- Never auto-focus on mount or after reserving.

---

## 2. Mixer panel

### 2.1 Where it lives, and why

A **third nav tab in the `aside`**: `[ ♪ เพลง ] [ 🎚 เสียง ] [ ⚙ ตั้งค่า ]`.
`nav` goes from `repeat(2, 1fr)` to `repeat(3, 1fr)`.

- **Not a modal or a drawer over the stage.** The audience sees the same
  window, so either would cover the lyrics mid-song.
- **Not a drawer under the transport bar.** It would shrink the lyric area
  while a singer is reading it.
- **A tab is the low-rebuild choice.** It reuses the existing
  `hidden={tab !== …}` panel pattern. The search query lives in `App`
  state (`filter`), so switching to 🎚 and back loses nothing.
- **Quick access from the transport bar.** Add one transport button
  **🎚 เสียง** that switches the aside to the mixer tab. When any EQ band
  is non-zero, vocal cut is above 0, or a channel is muted, that button
  shows a small accent dot and its `title` reads **มีการปรับเสียงอยู่**.
  The button stays hidden in fullscreen like the rest of the transport.
- **Fullscreen hides the aside, so the mixer is unreachable there. This is
  intentional:** fullscreen is the audience view. The host presses Esc to
  adjust.

### 2.2 EQ model: one EQ per source

MIDI (SoundFont synth) and YouTube (mastered commercial audio) need
different corrections, so they keep **separate** EQ values, both persisted
in localStorage (`mixer.eq.midi`, `mixer.eq.youtube`) and restored on
launch.

- **When `youtubeAudioAvailable` is true:** the panel shows a two-option
  segmented control **เพลง MIDI | YouTube** above the EQ. It auto-selects
  the source currently playing whenever the source changes, and the host
  can switch manually to pre-set the other one. The tab of the playing
  source shows a small "● กำลังเล่น" marker.
- **When `youtubeAudioAvailable` is false (T-DSP2 failed or not merged):**
  no segmented control, no vocal-cut slider, no YouTube wording anywhere
  except the one honest note below. The EQ section header reads
  **อีควอไลเซอร์ · เพลง MIDI** so its scope is clear. While a YouTube clip
  is playing, one muted line appears under the header:
  **คลิป YouTube ใช้เสียงต้นฉบับ อีควอไลเซอร์นี้มีผลกับเพลง MIDI เท่านั้น**.
  That is an informational sentence, in the same style as the existing
  "YouTube ปรับคีย์ไม่ได้". It is **not** a disabled control.

Capability is a prop decided once at startup (feature-detected by the T-DSP2
bridge). It is never inferred from what is playing.

### 2.3 Layout

```
┌──────────── aside · 🎚 เสียง tab ────────────┐
│ [ เพลง MIDI ● กำลังเล่น |  YouTube ]          │ ← only if YT available
│                                             │
│ อีควอไลเซอร์                  [ รีเซ็ตทั้งหมด ] │
│ ( ปกติ ) ( เบสแน่น ) ( ร้องชัด ) ( ลดแหลม )      │ ← preset chips
│                                             │
│ ทุ้ม      90 Hz  [−]  ━━━━━●━━━━━  [+]  +2 dB  │
│ กลางต่ำ  250 Hz  [−]  ━━━━━●━━━━━  [+]   0 dB  │
│ กลาง     1 kHz  [−]  ━━━━●━━━━━━  [+]  −1 dB  │
│ กลางสูง  3 kHz  [−]  ━━━━━●━━━━━  [+]   0 dB  │
│ แหลม     8 kHz  [−]  ━━━━━━●━━━━  [+]  +1 dB  │
│                                             │
│ ─────────────────────────────────────────── │
│ ตัดเสียงร้อง (YouTube)                 60 %   │ ← only on YouTube view,
│ [−]  ━━━━━━━━━━━━●━━━━━━━  [+]               │   only if YT available
│ ตัดแบบซ้าย-ขวา ได้ผลดีกับบางเพลงเท่านั้น          │
│ ─────────────────────────────────────────── │
│ ช่องเสียง MIDI                                 │ ← only on MIDI view
│ [■ ปิดทำนองนำ (Guide) ]  ← large toggle        │
│ ▸ ช่องเสียงทั้งหมด (12)                         │
│   ch 1 เปียโน          [ เปิด ]                │
│   ch 4 ทำนองนำ ★        [ ปิด ]                │
│   …                                         │
│ มีผลเมื่อเริ่มเพลงใหม่ · [ เริ่มเพลงนี้ใหม่ ]        │ ← only when pending
└─────────────────────────────────────────────┘
```

### 2.4 EQ band row

- One row per band, min-height 56px, grid columns:
  label (Thai name 18px/700 over frequency 13px muted) | ⊖ button | track |
  ⊕ button | value.
- Bands and labels (frequencies match the reference algorithm's shelving
  and peaking points; take the final numbers from T-DSP1/T-DSP2 constants,
  don't hard-code them in two places):

  | key | Thai label | sub-label |
  |---|---|---|
  | `low` | ทุ้ม | 90 Hz |
  | `lowMid` | กลางต่ำ | 250 Hz |
  | `mid` | กลาง | 1 kHz |
  | `highMid` | กลางสูง | 3 kHz |
  | `high` | แหลม | 8 kHz |

- Range −8 to +8 dB, step 1 dB. ⊖/⊕ are 48×48 buttons, each one step,
  disabled at the ends, `aria-label="ลด{label} 1 dB"` / `"เพิ่ม{label} 1 dB"`.
- The track is a horizontal range input (styled with the cross-engine
  tokens in §4; no vertical writing-mode tricks). It shows a centre tick at
  0 dB. The filled part runs **from the centre** to the thumb: accent pink
  for boost, `--midi` blue for cut. Thumb 28px visual, 48px hit area.
  `aria-valuetext="{label} {±n} เดซิเบล"`.
- Value: tabular numerals, 18px, fixed width, always signed ("+2 dB",
  "0 dB", "−3 dB" with a real minus sign). Tapping the value resets that
  band to 0 dB (`title="แตะเพื่อกลับเป็น 0"`). Double-clicking the track
  does the same.
- Non-zero bands show the value in `--sung` yellow, so a glance from across
  the room shows what was changed.

Presets (chips, 48px tall, pill, `aria-pressed` on the one matching the
current values; none pressed if the values are custom):

| Chip | low | lowMid | mid | highMid | high |
|---|---|---|---|---|---|
| **ปกติ** | 0 | 0 | 0 | 0 | 0 |
| **เบสแน่น** | +5 | +2 | 0 | 0 | +1 |
| **ร้องชัด** | −2 | 0 | +3 | +3 | +1 |
| **ลดแหลม** | 0 | 0 | 0 | −3 | −5 |

**รีเซ็ตทั้งหมด** (secondary, 48px) applies **ปกติ** to the selected source
only. No confirm: it is easy to undo by ear, and it is never destructive.

### 2.5 Vocal cut (YouTube only, only when available)

- Rendered only when `youtubeAudioAvailable` and the YouTube view is
  selected. Otherwise it is absent from the DOM.
- Label **ตัดเสียงร้อง (YouTube)**, value at the right, **{n} %**, 18px.
  0 % reads **ปิด**.
- Range 0–100 %, step 5, ⊖/⊕ step 10. Same track style as EQ, but the fill
  runs from the left edge.
- Permanent caption, muted 14px:
  **ตัดแบบซ้าย-ขวา ได้ผลดีกับบางเพลงเท่านั้น เสียงร้องอาจเหลืออยู่บ้าง**.
  This honest-status line is required by guardrail 4's spirit: don't
  overclaim.
- If T-DSP4 (AI separation) ever lands, an engine selector is a later
  design. Don't reserve space for it now.

### 2.6 MIDI channel mute

T-DSP1 implements mute **before playback** (`kuma-midi` rewrites the song
before the synth is built, like pitch). So a mute change cannot apply live,
and the design must not pretend it does.

- **Primary control:** one large toggle button (full width, 56px)
  **ปิดทำนองนำ (Guide)** / pressed state **ทำนองนำปิดอยู่ · แตะเพื่อเปิด**.
  It mutes the channel(s) T-DSP1 flags as melody/guide. If the current song
  has no flagged channel, the button is absent and the channel list opens
  by default.
- **Secondary:** a `<details>` **ช่องเสียงทั้งหมด ({n})** listing only the
  channels present in the current song (from a T-DSP1 prop). Each row,
  48px: `ch {n}`, the instrument name (GM program name in Thai or English as
  T-DSP1 supplies it), a ★ marker plus "ทำนองนำ" on melody-flagged rows, and
  an on/off toggle reading **เปิด** / **ปิด**. Channel 10 drums are labelled
  **กลอง**.
- **Scope:** the guide toggle persists by role (melody flag) across songs
  and app restarts (localStorage); numeric per-channel mutes from the list
  apply to the current song only and reset when the next song starts. If
  T-DSP1 exposes only per-channel numbers, the UI maps the guide role to
  numbers per song from the `melody` flags.
- **Pending state:** when the mute set differs from what the playing song
  was started with, show a bar under the section (warning-tinted, not an
  error): **มีผลเมื่อเริ่มเพลงใหม่** plus a secondary button
  **เริ่มเพลงนี้ใหม่**. That button reuses the `.confirm-overlay` with
  **เริ่มเพลงนี้ใหม่เพื่อใช้การปิดเสียง? เพลงจะเริ่มจากต้น** / **ยกเลิก** /
  **เริ่มใหม่**. It is the same pattern as the existing key-change confirm.
  With nothing playing, there is no pending bar, and the choice simply
  applies to the next song.
- If T-DSP1 later supports live mute (prop `muteAppliesLive`), the pending
  bar and restart button disappear and the toggles act immediately. No
  other layout change.
- **Nothing playing, or YouTube playing:** the channel list can't be known.
  The section shows only the guide toggle (role-based, so it still makes
  sense) and the muted line **รายชื่อช่องเสียงจะขึ้นเมื่อเล่นเพลง MIDI**.

### 2.7 Mixer states summary

| State | What renders |
|---|---|
| Nothing playing, YT unavailable | EQ (MIDI scope) + presets, guide toggle, channel-list hint |
| MIDI playing, YT unavailable | EQ (MIDI scope), guide toggle, channel list, pending bar when relevant |
| YouTube playing, YT unavailable | EQ (MIDI scope) + the one informational line, guide toggle, channel-list hint |
| YT available, MIDI view | Segmented control + MIDI EQ + mute section |
| YT available, YouTube view | Segmented control + YouTube EQ + vocal cut. No mute section |
| Engine call failed | The control snaps back to the last confirmed value, and the transport status line (`message`) shows **ปรับเสียงไม่ได้: {reason}** |

---

## 3. Component and prop breakdown (no code)

The new pieces replace the internals of `SongSearch.tsx` and add a
`MixerPanel`. `App.tsx` changes nav (3 columns), lifts `ytKey`, owns mixer
state and wiring, and renders the key field in ⚙. `NowPlayingView.tsx` gains
only the 🎚 transport button (`MixerIndicator`) and two props for it.

Nav labels: with 3 columns (~110px each at 360px), the current
`♪ เพลง (71400)` won't fit with `nowrap`. Use plain labels **♪ เพลง**,
**🎚 เสียง**, **⚙ ตั้งค่า**. The catalog count already appears in the local
section head (state A).

### Search

- **`SongSearch`** (exists, now a container). Keep its current props
  (`tab`, `songs`, `filter`, `setFilter`, `busy`, `onPlay`, `onReserve`) and
  add:
  - `ytKey: string` (lifted into App, see §1.2 item 5)
  - `isPlaying: boolean`, which gates the play-now confirm
  - `onOpenSettings: () => void`, for state H
  - `requestConfirm: (text, confirmLabel) => Promise<boolean>`, optional,
    if the implementer generalizes App's existing `pendingPitch` overlay
    into a reusable confirm. Otherwise SongSearch renders its own
    `.confirm-overlay`.

  It owns YouTube state (`status: "idle" | "pending" | "results" | "empty" |
  "error" | "quota" | "nokey"` plus the separate link-mode flag), results, last query, request sequence,
  auto-search timer). Its memo comparator gains `isPlaying`.
- **`SearchField`**: `value`, `onChange`, `onEnter`, `onClear`. Purely
  presentational. Handles Escape as in §1.7.
- **`YouTubeStatusBar`**: `state`, `query`, `cached`, `count`, `softLimit`,
  `autoArmed`, `onSearch`, `onRetry`, `onOpenSettings`. Renders all
  status-bar copy from §1.5. Its root is a `<button>` when actionable,
  otherwise a `<p role="status">`.
- **`ResultSection`**: `title`, `count`, `tone: "midi" | "youtube"`,
  `collapsedTo?: number`, `expanded`, `onToggleExpanded`, `children`.
- **`SongRow`**: `kind`, `title`, `subtitle`, `onReserve`, `onPlay?`,
  `playDisabled?`. Owns the 1.5s "✓ จองแล้ว" flash.
- **`LinkReserveCard`**: `videoId`, `onReserve(title)`.
- **Helpers (non-UI):** `isQuotaError(body)`, `ytSearchCounter` (get,
  increment, Pacific-date key), `quotaBlockedUntil`
  (localStorage-persisted).

### Mixer

- **`MixerPanel`**, `memo`. Props:
  - `hidden: boolean` (tab gate)
  - `youtubeAudioAvailable: boolean`
  - `playingSource: "midi" | "youtube" | null`
  - `midiEq: EqGains`, `youtubeEq: EqGains`, where `EqGains` =
    `{ low, lowMid, mid, highMid, high }` in dB
  - `onEqChange(source, gains)`
  - `vocalCut: number` (0–100), `onVocalCutChange(value)` (only used when
    available)
  - `channels: { channel: number; name: string; melody: boolean }[] | null`
    (null when unknown)
  - `mutedChannels: number[]`, `muteGuide: boolean`, `onMuteChange(...)`
  - `mutePending: boolean`, `muteAppliesLive: boolean`
  - `onRestartForMute()`

  It keeps the selected segment, the open/closed disclosure and the
  in-drag value in local state, so the 40ms App re-render doesn't fight a
  drag. Like `SongSearch`, it needs a custom memo comparator that compares
  data props and ignores callback identity (App passes inline closures),
  otherwise plain `memo` still re-renders it every 40ms.
- **`SourceSwitch`**: `value`, `playing`, `onChange`. Rendered only when
  YouTube audio is available.
- **`EqBandRow`**: `band`, `label`, `freqLabel`, `value`, `onChange`,
  `onReset`.
- **`PresetChips`**: `value: EqGains`, `onApply(gains)`.
- **`VocalCutRow`**: `value`, `onChange`.
- **`ChannelMuteList`**: `channels`, `muted`, `onToggle`.
- **`MixerIndicator`** (inside `NowPlayingView` transport): `active:
  boolean`, `onOpen()`.

### Implementer notes

- **Coalesce engine calls.** While dragging, send at most one IPC (or one
  YouTube-bridge message) per animation frame, plus a final one on
  release. The real-time rule (guardrail 7) lives on the Rust side, but
  flooding `invoke` from a 60Hz drag isn't free either. ⊖/⊕ and presets
  send one call each.
- **Re-apply on every restart of audio.** `YouTubeScreen` is keyed by
  `video.run`, so every YouTube song gets a fresh iframe and the injected
  bridge loses its state. On every `onYouTubeReady`, push the current
  YouTube EQ and vocal-cut values. Push the stored MIDI EQ once at startup,
  and again on each `play_song`/deck switch if T-DSP1's EQ turns out to be
  per-deck. The mixer must never show values the speakers aren't playing.
- **Persistence:** EQ and mute settings go to localStorage. Vocal cut
  resets to 0 at app start, so a new session never starts with vocals
  silently removed.
- **New text:** all new user-visible strings are Thai, UTF-8, as written
  above. Don't translate the band frequency labels or "dB".
- **Acceptance:** `npm --prefix apps/desktop/ui run build` from the repo
  root, per T-U1.

---

## 4. Tokens (extend `App.css` `:root`, don't replace)

Keep the five existing variables and their values (`--panel`, `--line`,
`--muted`, `--accent`, `--sung`), the radial-gradient stage, and the
pink/yellow karaoke identity. Add these, and replace the literal colours
already in the file with the new names (the badge colours, `#221b3f`,
`#0f0c20`, `#3a2b6e`, and the offline badge's inline `#ffb4a8`/`#7a2a20`).

```
:root {
  /* existing — unchanged */
  --panel: #17122b;  --line: #2d2550;  --muted: #a59fc4;
  --accent: #ff3d8b; --sung: #ffd23f;

  /* surfaces (promoted from literals already in App.css) */
  --bg: #0d0a1a;
  --surface: #221b3f;          /* button / chip default */
  --surface-hover: #2a2150;    /* row hover */
  --surface-active: #3a2b6e;   /* active nav tab, pressed toggle */
  --field: #0f0c20;            /* input background */
  --text: #f4f2ff;

  /* source colours (promoted from .badge.midi / .badge.yt) */
  --midi: #9fd3ff;   --midi-line: #2a4a66;   --midi-soft: #9fd3ff1f;
  --yt: #ff9fba;     --yt-line: #5a2340;     --yt-soft: #ff9fba1f;

  /* status */
  --ok: #7be3a8;     --ok-line: #23573c;
  --warn: #ffb4a8;   --warn-line: #7a2a20;   --warn-soft: #ffb4a81a;

  /* type: Thai needs generous line-height */
  font-family: "Leelawadee UI", "Thonburi", "Sukhumvit Set", Tahoma,
               system-ui, sans-serif;  /* system fonts only, no webfont */
  --fs-xs: 13px;  --fs-sm: 15px;  --fs-md: 16px;
  --fs-lg: 18px;  --fs-xl: 20px;  --fs-2xl: 24px;
  --lh-thai: 1.5;
  --fw-bold: 700;

  /* spacing (4px base) */
  --sp-1: 4px;  --sp-2: 8px;  --sp-3: 12px;
  --sp-4: 16px; --sp-5: 24px; --sp-6: 32px;

  /* shape and targets */
  --radius-sm: 8px;  --radius-md: 12px;  --radius-pill: 999px;
  --tap: 48px;        /* minimum hit target for every new control */
  --field-h: 56px;    /* the search box */
  --row-h: 64px;      /* result rows */
  --aside-w: clamp(360px, 28vw, 440px);

  /* range tracks (cross-engine) */
  --track-h: 8px;  --thumb: 28px;

  /* motion */
  --ease: cubic-bezier(.2, .8, .2, 1);  --dur: 160ms;
}
```

Usage rules:

- `.app` grid uses `var(--aside-w)` instead of the hard-coded `360px`. On a
  1920px projector output the aside widens to 440px. The stage keeps
  roughly 77% of the width.
- Every new interactive element uses `min-height: var(--tap)`. Don't shrink
  the existing queue buttons in this ticket (out of scope), but the new
  mixer and search controls must not copy the queue's `padding: 2px 8px`.
- Body text in the aside: `--fs-md`. Result titles: `--fs-lg`. The search
  field: `--fs-xl`. Badges rise from 10px to `--fs-xs`, because 10px Thai
  is unreadable at distance.
- Thai blocks use `line-height: var(--lh-thai)` so tone marks and vowels
  above and below (ไม้เอก, สระอุ) don't clip. Single-line rows clip with
  ellipsis, never `overflow: hidden` on a fixed height smaller than
  1.5em.
- The section separator for YouTube is a 1px `--yt-line` rule with the
  label pill (`--yt-soft` background, `--yt` text, `--radius-pill`).
  The local section head uses a 3px `--midi` left rule.
- Status bar tones: neutral uses `--muted` on `--panel`, action uses
  `--text` with a `--surface` background and accent border on hover,
  success uses `--ok`, warning uses `--warn` on `--warn-soft` with a
  `--warn-line` border.
- Focus is the existing 2px `--sung` outline. Keep it, because yellow on
  purple reads well across the room.
- `prefers-reduced-motion`: no skeleton shimmer, no slide. Use only colour
  and opacity changes within `--dur`.
- Contrast check: all text tokens above on `--panel` (#17122b) clear WCAG
  AA 4.5:1 (`--muted` ≈ 7:1, `--midi`/`--yt` > 9:1). Light text on
  `--accent` (#ff3d8b) is only about 3.3:1, which fails AA below the
  large-text threshold (18.66px bold). Primary buttons (`button.primary`,
  the จอง buttons, the confirm actions) therefore use **dark text
  `var(--bg)` on `--accent`** (about 5.8:1) at `--fs-lg` bold. Never put
  light small text on accent.
