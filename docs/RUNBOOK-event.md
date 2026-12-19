# Event runbook — 2026-12-25

For the host running KUMA Karaoke Studio at the New Year event. Every
step under "User-only steps" needs a human at the keyboard — no worker
or automation does these (AGENTS.md guardrail 0, ADR-0001/0005).

## 1. A week before: rehearsal

1. Run the full test suite from the repo root:
   ```
   cargo test --workspace
   npm --prefix apps/desktop/ui run build
   npm --prefix apps/user-panel run build
   cd apps/backend-laravel && composer install --no-interaction --quiet && php artisan test && cd ../..
   ```
   All must pass before rehearsal.
2. [USER] Build and run the packaged desktop app on the actual event
   machine (T-PKG-YT's checklist): confirm YouTube playback works in
   the packaged `.app`/`.exe`, not just `tauri dev`.
3. [USER] Deploy the Laravel backend to `mhee-dev.rbru.ac.th`: push the
   code, run migrations, put real `.env` values there (`APP_KEY`,
   `YOUTUBE_API_KEY`, DB config). This repo never holds that `.env` or
   any secret.
4. [USER] Open the Cloudflare Tunnel from inside the university LAN and
   note the `https://*.trycloudflare.com` URL it prints.
5. [USER] On a phone on the actual event Wi-Fi (not home Wi-Fi, not a
   VPN): confirm `http://mhee-dev.rbru.ac.th` is reachable directly, and
   that the tunnel URL from step 4 also loads the guest SPA
   (`/guest/`). If direct LAN access to `mhee-dev` fails on the real
   venue network, the Laravel-hub design needs a fallback (an embedded
   LAN server in `kuma-lan`) — stop and raise this as a new planning
   question, do not patch around it live.
6. [USER] On the desktop app's settings tab, set `guestBaseUrl` to the
   tunnel URL (or the LAN URL if guests are LAN-only for this event),
   and the host token for the session.
7. [USER] Full rehearsal on the real hardware: speakers/TV output,
   QR code on the TV overlay scanned by a real phone, a real song
   request end-to-end (request -> queue -> play -> status updates),
   one MIDI->MIDI transition, one MIDI->YouTube handoff.
   **TV as a second screen (G1):** with the venue TV plugged in as a
   second display (extended, not mirrored), press "เปิดจอทีวี" (or `T`)
   and check: the stage window goes fullscreen on the TV, not the
   laptop; lyrics on the TV move in time with the music; a YouTube
   clip shows (no error 153) and plays on the TV only, with its sound
   once; pause, key, volume and EQ from the laptop reach the TV clip;
   press `T` mid-clip and the clip carries on in the laptop window
   from about the same second, then `T` again moves it back; closing
   the TV window with Alt+F4 also brings the stage back to the laptop.
   If the TV window opens on the laptop instead, set Windows display
   mode to "Extend", drag it to the TV and press `F` in it.
8. [USER] Close the Cloudflare Tunnel after the rehearsal. It is opened
   again only for the event itself (step by step in section 2), never
   left running.

**Fixes only after this point per the project schedule (Dec 18-20
gate in docs/PLAN-event.md §4): no new features between rehearsal and
the event, bug fixes only.**

## 2. Day of the event

1. [USER] Start the Laravel backend on `mhee-dev` (if not already
   running as a persistent service) and confirm `php artisan
   migrate:status` shows no pending migrations.
2. [USER] Open the Cloudflare Tunnel; note the URL. If it differs from
   rehearsal's URL, update `guestBaseUrl` in the desktop app's settings
   and regenerate the TV overlay's QR code (it reads the setting live).
3. [USER] On the event machine, launch the packaged desktop app, load
   the NCN root and SoundFont paths in Settings, confirm "พร้อมแล้ว พบ
   N เพลง" shows a sane song count.
4. [USER] Create/confirm the session and host token for tonight; set
   the transition mode (SmartNonstop is the default, 4s crossfade) if
   different from rehearsal.
5. [USER] Press "เปิดจอทีวี" (`T`) so the stage goes fullscreen on the
   venue TV, and check the idle screen there shows the join QR code so
   guests can request songs (the "Q" overlay still works on the
   laptop screen as before).
6. Keep this runbook open during the event for the recovery steps
   below; nothing past this point needs a developer unless something
   in section 3 happens.

## 3. If something breaks during the event

- **Guest requests stop arriving:** check the tunnel is still up
  (reopen it if Cloudflare dropped it — [USER] action, same as step
  2.2). The desktop sync client retries every poll; no app restart
  needed once the tunnel is back.
- **A song fails to play (audio device error):** the app shows "
  อุปกรณ์เสียงมีปัญหา ตรวจลำโพงแล้วกดเล่นใหม่" and stops. Check the
  physical audio output, then press play on the next item manually.
- **A MIDI file won't load:** the catalog's known residual-failure
  buckets are documented in `docs/research/ncn-residual-failures.md`
  (uppercase `.MID` filenames, a `Lock`/`Good` legacy header, or a
  cursor file too corrupted to repair). Skip to the next request; do
  not attempt a live fix on these.
- **YouTube playback fails or an ad won't skip:** this app never skips
  or blocks ads (guardrail 4) — that is expected YouTube behavior, not
  a bug. If the video itself won't load, skip to the next item.
- **Admin Panel command (skip/remove/move) doesn't take effect:** it is
  polled, not instant (a few seconds' delay is normal); if it never
  applies, use the desktop app's own controls directly as a fallback.

## 4. After the event

1. [USER] Close the Cloudflare Tunnel.
2. [USER] Stop/pause the Laravel backend on `mhee-dev` if it was
   brought up only for this event (guardrail 0: authorized for this
   one event only, not a standing deployment).
3. Export or back up the session's data (queue history, requests) from
   `mhee-dev` if the user wants a record; this is a user decision, not
   an automated step.

## Build บน Windows (เครื่องวันงาน เลือกเมื่อ 2026-12-10)

ติดตั้งก่อน: Git, Node.js LTS, pnpm 10, Rust (MSVC) พร้อม Visual Studio C++ Build Tools, WebView2 Runtime

1. นำโค้ดมา: `git clone https://github.com/ptsuriya/kuma-karaoke.git` (หรือ `git pull`)
2. คัดลอกโฟลเดอร์ `apps/desktop/ui/public/ai/vendor/` (ราว 41 MB ไม่อยู่ใน git) จากเครื่อง Mac มาไว้ที่เดิม
3. คัดลอกคลังเพลง NCN และ SoundFont มาไว้ในเครื่อง
4. จากโฟลเดอร์ repo:

```
pnpm install
cd apps/desktop
ui\node_modules\.bin\tauri.cmd build
```

ถ้าไม่พบ `tauri.cmd` ใช้ `pnpm --filter @kuma/desktop-ui exec tauri build` จาก `apps/desktop`

### เช็กบนเครื่อง Windows (ยังไม่เคยลองเลย)

- [ ] เปิดแอป โหลดคลังเพลงและ SoundFont เล่นเพลง MIDI ได้ เนื้อร้องภาษาไทยถูก
- [ ] เล่นคลิป YouTube ได้ และเห็นปุ่มคีย์ (ถ้าขึ้นว่า "บน Mac" แปลว่าตรวจเครื่องผิด)
- [ ] ตัดเสียงร้องแบบซ้าย-ขวา (ปิดช่อง "ตัดด้วย AI") แล้วได้ยินความต่าง
- [ ] ปรับคีย์ และ EQ ของคลิป แล้วได้ยินความต่าง
- [ ] ความดังสม่ำเสมอ (แผงเสียง, เปิดเป็นค่าเริ่มต้น): จองเพลง MIDI 3-4 เพลงที่ดังไม่เท่ากัน (มีเพลง .emk อย่างน้อย 1 เพลง) ต่อด้วยคลิป YouTube 1 คลิป ลองทั้งตอนเปิดและไม่เปิดจอทีวี ฟังผ่านลำโพงจริง ตอนเปลี่ยนเพลงต้องไม่ดังขึ้นหรือเบาลงกะทันหัน เพลงที่ยังไม่เคยวัดและกดเล่นทันที อาจค่อยๆ ปรับระดับในราว 2 วินาทีแรก (วัดเสร็จในราว 1-2 วินาที) ปิดสวิตช์แล้วความดังกลับเป็นของเดิมของแต่ละเพลง ดัน EQ ของเพลง MIDI ทุกแบนด์ +8 dB กับเพลง MIDI ที่ดังที่สุด เสียงต้องไม่แตก (limiter ที่ -1 dBFS ใช้กับเสียง MIDI เท่านั้น คลิป YouTube ปรับด้วย `setVolume` ลง 2 dB อย่างเดียว) ผลวัดเก็บใน `.kuma_loudness.v1.json` ข้าง `.kuma_catalog.v6.json` ในโฟลเดอร์คลังเพลง ลบไฟล์นี้ได้ถ้าอยากวัดใหม่ทั้งหมด
- [ ] เปิด AI: สถานะขึ้น "AI พร้อม" เสียงร้องหาย ภาพกับเสียงตรงกัน
- [ ] ระหว่างโฆษณา เสียงปกติ
- [ ] เปิดเพลงยาว 10 นาที AI ไม่หลุดเป็น "การ์ดจอช้าเกินไป"
- [ ] กด Space พักเพลง MIDI แล้วเสียงเงียบไม่มีเสียงแตก กดอีกครั้งเล่นต่อจากจุดเดิม เนื้อร้องตรงกับเสียง
- [ ] พักเพลงตอนใกล้จบที่เตรียมเพลงถัดไปไว้ แล้วเล่นต่อ เพลงถัดไปยังต่อให้เอง
- [ ] เลื่อนระดับเสียงรวม ทั้งเพลง MIDI และคลิป YouTube เสียงเบาลงจริงและไม่มีเสียงแตก
- [ ] แท็บ ตั้งค่า มีช่อง YouTube API key ใส่แล้วค้นหาคลิปได้
- [ ] ความเร็วเพลง MIDI: ระหว่างร้องกด `]` จนถึง 130% แล้ว `[` จนถึง 70%
  จังหวะเร็ว/ช้าลงจริง แต่เสียงสูงต่ำของดนตรีไม่เปลี่ยน ไม่มีเสียงแตก
  เนื้อร้องยังตรงกับเสียงตลอดเพลง และป้าย BPM เปลี่ยนตาม
- [ ] ตั้งความเร็วเพลงถัดไปในคิวเป็น 120% (โหมดเฟดต่อเพลง) เพลงเริ่มที่ 120%
  และเฟดต่อเพลงหลังจากนั้นยังเริ่มหลังเนื้อร้องบรรทัดสุดท้าย ลองซ้ำที่ 80%
  ว่าโน้ตท้ายเพลงไม่ถูกตัดก่อนเฟดจบ
- [ ] เปลี่ยนความเร็วกลางเพลงตอนใกล้จบ (มีเพลงถัดไปเตรียมไว้) แล้วเพลงถัดไป
  ยังต่อเองตามปกติ
- [ ] คลิป YouTube: กด `]` แล้วความเร็วเปลี่ยนเป็นค่าที่คลิปมีให้ (เช่น 125%)
  ป้ายแสดงค่าจริง ปรับคีย์และตัดเสียงร้องพร้อมกันยังใช้ได้
- [ ] ปุ่มไมค์ (หรือกด `V`): เพลง MIDI ปิดทำนองนำ, คลิป YouTube ตัดเสียงร้อง กดอีกครั้งกลับเป็นเดิม
- [ ] EQ 10 ย่าน: ลองพรีเซ็ต "ดนตรีสด" และ "ห้องก้อง" ฟังจากลำโพงจริงทั้ง MIDI และ YouTube แล้วกด "เทียบเสียงเดิม" ต้องได้ยินต่าง ลากจุดบนกราฟแล้วเสียงเปลี่ยนตาม
- [ ] ต่อเพลง MIDI อัตโนมัติ (Nonstop) แล้วกดปิดช่องเสียงในเพลงใหม่ ต้องเงียบจริง
- [ ] เสียงดนตรี MIDI: เลื่อนเสียงก้องเป็น 0% และ 200% ระหว่างเพลง ต้องได้ยินต่าง ลองชุดกลอง ลูกทุ่ง / ROCK / JAZZ แล้วกลองเปลี่ยนทันที
- [ ] ตั้งค่า > เสียงดนตรี (SoundFont): ลองทั้ง 4 ชุด (LIVE, BES-ROOM, BES-PA-V2, BES-YAMAHA) กับเพลงเดียวกันบนลำโพงจริง แล้วเลือกชุดที่ใช้ในงาน
- [ ] ค้นหา: พิมพ์ชื่อเพลงโดยไม่ใส่วรรณยุกต์ (เช่น ขอใจเธอแลกเบอรโทร) ต้องเจอ และพิมพ์ท่อนร้องที่จำได้ ต้องมีหัวข้อ "เจอในเนื้อร้อง"
- [ ] ขอเพลงจากมือถือแขก: ขอจนครบจำนวน (ค่าเริ่มต้น 3) เพลงที่ 4 ต้องขึ้นข้อความให้รอ กด "ยกเลิก" เพลงที่รออยู่แล้วเพลงหายจากคิวบนเครื่องโฮสต์
- [ ] ตอนเพลงของแขกเล่น: มือถือแขกกด พัก / ปิดทำนองนำ / จบเพลง แล้วเครื่องโฮสต์ทำตาม (มือถือคนอื่นต้องไม่มีปุ่มนี้)
- [ ] ตั้งค่า > ตั้ง PIN ผู้ดูแล แล้วเปิดหน้า `#/admin/<รหัสห้อง>` บนมือถือ ใส่ PIN ผิดต้องขึ้น "PIN ไม่ถูกต้อง" ใส่ถูกแล้วจัดคิวได้
- [ ] หลัง deploy backend ใหม่: รัน `php artisan migrate` บนเซิร์ฟเวอร์งาน (ตาราง admin_tokens และคอลัมน์ใหม่ของ sessions, และคอลัมน์ `payload` ของ host_commands สำหรับตั้งค่าจากแท็บเล็ต)
- [ ] แท็บเล็ต: หน้าแอดมิน หัวข้อ "ปรับค่าเครื่อง" ลองเลื่อนความดัง เปลี่ยนธีม แก้ข้อความบนจอ เครื่องโฮสต์ต้องเปลี่ยนตามภายใน 2-3 วินาที
- [ ] ธีม: ตั้งค่า > ธีม เลือกธีมงาน (หรืออัปโหลดโลโก้งานแล้วเลือก "ตามโลโก้") เช็กว่าจอทีวีเปลี่ยนตามและตัวหนังสืออ่านออก
- [ ] จอเดียว: ซ่อนเมนูด้านข้าง (`M`) พิมพ์ชื่อเพลง ช่องค้นต้องขึ้นบนจอพร้อม QR


## เสียง YouTube (ตัดเสียงร้อง, EQ, คีย์, AI)

- ใช้ได้เฉพาะ build บน Windows และต้องลองบนเครื่องจริงก่อนวันงาน บน Mac ปุ่มถูกปิด
- ถ้า build บนเครื่องที่มี repo watch_together: `node apps/desktop/copy-ai-assets.mjs` แทนการคัดลอกโฟลเดอร์
