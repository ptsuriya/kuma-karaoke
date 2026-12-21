# รัน KUMA Karaoke บน Mac

โค้ดชุดเดียวกันใช้ได้ทั้ง Windows และ Mac (Apple Silicon และ Intel, macOS 11 ขึ้นไป)
ตัวแอปสำหรับ Mac ต้อง build บน Mac หรือให้ GitHub Actions build ให้ build จากเครื่อง Windows ไม่ได้

## ใช้ได้ / ใช้ไม่ได้บน Mac

| ส่วน | Mac |
|---|---|
| เพลง MIDI (NCN, EMK) เนื้อร้อง คีย์ ความเร็ว ทำนองนำ ปิดช่องเสียง | ได้ |
| EQ 10 ย่าน, เสียงก้อง/คอรัส, ชุดกลอง, เลือก SoundFont (เพลง MIDI) | ได้ |
| ค้นเพลงแบบไม่ใส่วรรณยุกต์ และค้นจากเนื้อร้อง | ได้ |
| คิว, จอที่ 2, จองจากมือถือ | ได้ |
| YouTube: เล่นคลิป | ได้ |
| YouTube: ปรับคีย์, ตัดเสียงร้อง, EQ ของคลิป | **ได้ เมื่อเปิด "เล่น YouTube ผ่าน Chrome"** (ตั้งค่า > YouTube, เปิดเป็นค่าเริ่มต้น, ต้องมี Google Chrome) แอปเปิด Chrome ของเครื่องเป็นหน้าต่างเล่นคลิป (docs/PLAN-youtube-chrome.md) ถ้าไม่มี Chrome หรือปิดสวิตช์ คลิปเล่นในแอปด้วยเสียงต้นฉบับ เพราะ WebKit ส่งเสียงคลิปให้แอปเป็นความเงียบ (docs/ISSUES.md ข้อ 7) |

ปรับคีย์และตัดเสียงร้องของ YouTube บน Mac ใช้ทาง Chrome ข้างบน

## วิธีที่ 1: โหลดตัวติดตั้งที่ GitHub build ให้

1. ที่ GitHub ของ repo ไปแท็บ **Actions** เลือก **Build desktop app** แล้วกด **Run workflow**
   (หรือ push tag เช่น `v0.1.0`)
2. รอจนเสร็จ (ราว 15-25 นาที) เปิดรอบนั้น โหลด artifact `kuma-desktop-macos-universal`
3. แตก zip เปิดไฟล์ `.dmg` แล้วลาก `kuma-desktop` ไปไว้ใน Applications
4. แอปไม่ได้เซ็นกับ Apple ครั้งแรก macOS จะไม่ยอมเปิด ให้รันคำสั่งนี้ใน Terminal ครั้งเดียว

   ```sh
   xattr -cr /Applications/kuma-desktop.app
   ```

5. เปิดแอป ไปที่ **ตั้งค่า** ใส่โฟลเดอร์ NCN และไฟล์ SoundFont แล้วกดโหลดรายชื่อเพลง
   ครั้งแรกจะอ่านคลังราวหนึ่งนาที แล้วเก็บแคชไว้ในโฟลเดอร์ NCN

ตัวติดตั้งจาก GitHub ไม่มีไฟล์ AI (ไม่อยู่ใน git) แต่บน Mac ปุ่ม AI ปิดอยู่แล้วจึงไม่กระทบ

## วิธีที่ 2: build เองบน Mac

ต้องมี Xcode Command Line Tools (`xcode-select --install`), Rust (<https://rustup.rs>) และ Node LTS

```sh
git clone https://github.com/ptsuriya/kuma-karaoke.git
cd kuma-karaoke
```

รันแบบพัฒนา (แก้โค้ดแล้ว build ใหม่เอง):

```sh
KUMA_NCN_ROOT="/path/to/NCN" KUMA_SOUNDFONT="/path/to/font.sf2" scripts/run-kuma-mac.sh
```

ทำเป็นแอปติดตั้ง:

```sh
npm ci --prefix apps/desktop/ui
cd apps/desktop
ui/node_modules/.bin/tauri build
```

ได้ไฟล์ที่ `target/release/bundle/macos/kuma-desktop.app` และ `.dmg` ที่ `target/release/bundle/dmg/`

## ไฟล์ที่ต้องคัดลอกเอง

ไม่อยู่ใน git ต้องคัดลอกจากเครื่อง Windows หรือไดรฟ์ (เก็บไว้นอก repo หรือในโฟลเดอร์ที่ git ไม่สนใจ)

- โฟลเดอร์ `NCN` (มี `SONG`, `LYRICS`, `CURSOR` และ `EMK` ถ้ามี)
- SoundFont `.sf2` (SOMSAK2009 2026: LIVE, BES-ROOM, BES-PA-V2, BES-YAMAHA) วางไว้โฟลเดอร์เดียวกัน
  หน้าตั้งค่าจะให้เลือกสลับชุดได้

ไฟล์ `._*` ที่ macOS สร้างเวลาคัดลอกลงไดรฟ์ แอปข้ามให้เอง

## เช็กก่อนใช้งานจริงบน Mac

- [ ] เลือกลำโพงที่ใช้ใน **System Settings > Sound > Output** ก่อนเปิดแอป
- [ ] เล่นเพลง MIDI 2-3 เพลง ฟังว่าเสียงไม่สะดุด เนื้อร้องตรง
- [ ] เปิดคลิป YouTube ดูว่าเล่นได้ และปุ่มคีย์/ตัดเสียงร้องของคลิปถูกซ่อนไว้
- [ ] รายการอื่นทำตาม [RUNBOOK-event.md](RUNBOOK-event.md)
