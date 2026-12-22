import { useState, type CSSProperties } from "react";
import type { SyncConfig } from "../sync/config";
import { QRCodeSVG } from "qrcode.react";
import { Fold } from "./Fold";
import { ThemePanel } from "./ThemePanel";

export type TransitionMode = "Intro" | "Off" | "Gapless" | "SmartNonstop";

const MODES: Array<{ value: TransitionMode; label: string; hint: string }> = [
  { value: "Intro", label: "เปิดตัวคนร้อง", hint: "เพลงต่อกันไม่ขาดตอน หน้าส่งไมค์กับเสียงเปิดตัวขึ้นทับช่วงดนตรีต้นเพลง" },
  { value: "SmartNonstop", label: "Nonstop", hint: "เฟดเข้าเพลงถัดไปหลังเนื้อร้องบรรทัดสุดท้าย" },
  { value: "Gapless", label: "ต่อทันที", hint: "เพลง MIDI ต่อกันไม่มีช่วงเงียบ" },
  { value: "Off", label: "ปิด", hint: "จบเพลงแล้วค่อยเริ่มเพลงถัดไป" },
];

const SHORTCUTS: Array<[string, string]> = [
  ["Space", "พัก / เล่นต่อ"],
  ["N", "เพลงถัดไป"],
  ["+  −", "เพิ่ม / ลดคีย์เพลงที่เล่นอยู่"],
  ["[  ]", "ช้าลง / เร็วขึ้น 5% (70%-130%)"],

  ["F", "เต็มจอ"],
  ["Esc", "ปิด QR / ออกจากเต็มจอ"],
  ["Q", "QR ขอเพลง"],
  ["T", "เปิด / ปิดจอทีวี (จอที่ 2)"],
  ["M", "ซ่อน / แสดงเมนูด้านข้าง"],
  ["/", "ไปที่ช่องค้นหา (ซ่อนเมนูอยู่: เปิดช่องค้นบนจอ)"],
  ["พิมพ์", "ซ่อนเมนูอยู่: พิมพ์ชื่อเพลงได้เลย ช่องค้นขึ้นบนจอพร้อม QR"],
];

/** A SoundFont's file name without its folder or extension. */
function fontName(path: string) {
  return (path.split(/[\\/]/).pop() ?? path).replace(/\.sf2$/i, "");
}

export function SettingsPanel(props: {
  hidden: boolean;
  root: string;
  setRoot: (value: string) => void;
  soundfont: string;
  setSoundfont: (value: string) => void;
  /** The other `.sf2` files in the SoundFont's folder. */
  soundfontChoices: string[];
  onPickSoundfont: (path: string) => void;
  songCount: number;
  libraryLoading: boolean;
  onLoad: () => void;
  ytKey: string;
  setYtKey: (value: string) => void;
  /** Mac only: play clips through Chrome (chromeStage.ts). */
  chrome?: { wanted: boolean; setWanted: (value: boolean) => void; state: string; error: string };
  /** KUMA as a page in the user's own Chrome (docs/PLAN-web.md); `open` switches to it. */
  web: { note: string; open?: () => void };
  transitionMode: TransitionMode;
  setTransitionMode: (mode: TransitionMode) => void;
  crossfadeSeconds: number;
  setCrossfadeSeconds: (seconds: number) => void;
  banner: string;
  setBanner: (value: string) => void;
  sync: {
    config: SyncConfig;
    hasSession: boolean;
    online: boolean;
    status: string;
    updateConfig: (patch: Partial<SyncConfig>) => void;
    createSession: () => Promise<unknown>;
    uploadLibrary: () => Promise<unknown>;
    saveGuestRules: (limit: number, pin?: string | null) => Promise<boolean>;
  };
}) {
  const [showKey, setShowKey] = useState(false);
  const [guestLimit, setGuestLimit] = useState(String(props.sync.config.guestLimit));
  const [pin, setPin] = useState("");
  const [armNewRoom, setArmNewRoom] = useState(false);
  const adminUrl =
    props.sync.config.guestBaseUrl && props.sync.config.joinCode
      ? `${props.sync.config.guestBaseUrl.replace(/\/+$/, "")}/#/admin/${props.sync.config.joinCode}`
      : "";
  const { sync } = props;
  const fade = props.crossfadeSeconds;

  return (
    <section className="panel settings-panel" hidden={props.hidden}>
      <Fold id="library" title="คลังเพลง" alert={!props.libraryLoading && props.songCount === 0} value={props.libraryLoading ? "กำลังอ่าน…" : props.songCount > 0 ? `${props.songCount.toLocaleString("th-TH")} เพลง` : "ยังไม่มีเพลง"}>
        <label>
          โฟลเดอร์ NCN
          <input value={props.root} onChange={(event) => props.setRoot(event.target.value)} spellCheck={false} />
        </label>
        {props.soundfontChoices.length > 1 && (
          <label>
            เสียงดนตรี (SoundFont)
            <select value={props.soundfont} onChange={(event) => props.onPickSoundfont(event.target.value)}>
              {!props.soundfontChoices.includes(props.soundfont) && <option value={props.soundfont}>{fontName(props.soundfont)}</option>}
              {props.soundfontChoices.map((path) => (
                <option key={path} value={path}>
                  {fontName(path)}
                </option>
              ))}
            </select>
            <small className="set-note">เพลงถัดไปจะใช้ชุดเสียงที่เลือก เพลงที่เล่นอยู่ใช้ชุดเดิมจนจบ</small>
          </label>
        )}
        <label>
          ไฟล์ SoundFont (.sf2)
          <input
            value={props.soundfont}
            onChange={(event) => props.setSoundfont(event.target.value)}
            spellCheck={false}
          />
        </label>
        <div className="set-row">
          <button type="button" onClick={props.onLoad}>
            โหลดรายชื่อเพลง
          </button>
          <span className="set-note">{props.songCount > 0 ? `พบ ${props.songCount.toLocaleString("th-TH")} เพลง` : "ยังไม่ได้โหลด"}</span>
        </div>
      </Fold>

      <ThemePanel />

      <Fold id="youtube" title="YouTube" value={props.ytKey ? "ค้นคลิปได้" : "ยังไม่ได้ใส่ key"}>
        <label>
          YouTube Data API key
          <span className="set-inline">
            <input
              type={showKey ? "text" : "password"}
              value={props.ytKey}
              placeholder="วาง key ที่นี่ (ใส่ครั้งเดียว)"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => props.setYtKey(event.target.value.trim())}
            />
            <button type="button" onClick={() => setShowKey((value) => !value)}>
              {showKey ? "ซ่อน" : "แสดง"}
            </button>
          </span>
        </label>
        <p className="set-note">
          ใช้ค้นคลิปจากช่องค้นหา ค้นได้ราว 100 ครั้งต่อวัน (ใช้ร่วมกับมือถือแขก) วางลิงก์ YouTube ไม่เสียโควตา
        </p>
        {props.web.open && (
          <button type="button" onClick={props.web.open}>
            ย้าย KUMA ไปเปิดใน Chrome
          </button>
        )}
        <p className="set-note" role="status">{props.web.note}</p>
        {props.chrome && (
          <label className="set-check">
            <input
              type="checkbox"
              checked={props.chrome.wanted}
              onChange={(event) => props.chrome?.setWanted(event.target.checked)}
            />
            เล่น YouTube ผ่าน Chrome (ปรับคีย์ EQ ตัดเสียงร้องได้)
          </label>
        )}
        {props.chrome?.wanted && (
          <p className="set-note" role="status">
            {props.chrome.state === "ready"
              ? "Chrome พร้อม: คลิปจะขึ้นเต็มจอบนทีวีในหน้าต่าง Chrome"
              : props.chrome.state === "starting"
                ? "กำลังเปิด Chrome…"
                : props.chrome.state === "error"
                  ? `ใช้ Chrome ไม่ได้: ${props.chrome.error} · คลิปเล่นในแอปแบบเดิม`
                  : "Chrome ยังไม่เปิด"}
          </p>
        )}
      </Fold>

      <Fold id="transition" title="การต่อเพลง" value={MODES.find((mode) => mode.value === props.transitionMode)?.label}>
        <div className="segmented" role="radiogroup" aria-label="โหมดเปลี่ยนเพลง">
          {MODES.map((mode) => (
            <button
              key={mode.value}
              type="button"
              role="radio"
              aria-checked={props.transitionMode === mode.value}
              className={props.transitionMode === mode.value ? "is-on" : undefined}
              onClick={() => props.setTransitionMode(mode.value)}
            >
              {mode.label}
            </button>
          ))}
        </div>
        <p className="set-note">{MODES.find((mode) => mode.value === props.transitionMode)?.hint}</p>
        <label>
          ระยะเฟด <b className="set-value">{fade.toFixed(1)} วินาที</b>
          <input
            type="range"
            className="range"
            min="0"
            max="10"
            step="0.5"
            value={fade}
            style={{ "--value": `${(fade / 10) * 100}%` } as CSSProperties}
            onChange={(event) => props.setCrossfadeSeconds(Number(event.target.value))}
          />
        </label>
      </Fold>

      <Fold id="stage" title="หน้าจอผู้ชม" value={props.banner || "ไม่มีข้อความ"}>
        <label>
          ข้อความบนหน้าจอรอ
          <input
            value={props.banner}
            placeholder="เช่น สวัสดีปีใหม่ 2570"
            maxLength={60}
            onChange={(event) => props.setBanner(event.target.value)}
          />
        </label>
        <p className="set-note">ขึ้นใต้โลโก้ตอนยังไม่มีเพลงเล่น เว้นว่างถ้าไม่ต้องการ</p>
      </Fold>

      <Fold id="phones" title="ขอเพลงผ่านมือถือ" alert={!sync.hasSession || !sync.online} value={!sync.hasSession ? "ยังไม่มีห้อง" : sync.online ? `รหัส ${sync.config.joinCode}` : "ออฟไลน์"}>
        <label>
          ที่อยู่เซิร์ฟเวอร์ (backendUrl)
          <input
            value={sync.config.backendUrl}
            spellCheck={false}
            onChange={(event) => sync.updateConfig({ backendUrl: event.target.value })}
          />
        </label>
        <label>
          ที่อยู่ฝั่งแขก (guestBaseUrl)
          <input
            value={sync.config.guestBaseUrl}
            spellCheck={false}
            onChange={(event) => sync.updateConfig({ guestBaseUrl: event.target.value })}
          />
        </label>
        <div className="set-row">
          <button
            type="button"
            className={armNewRoom ? "is-armed" : undefined}
            onClick={() => {
              // A new room changes the QR and join code for every phone: ask once.
              if (sync.hasSession && !armNewRoom) {
                setArmNewRoom(true);
                window.setTimeout(() => setArmNewRoom(false), 6000);
                return;
              }
              setArmNewRoom(false);
              void sync.createSession();
            }}
          >
            {armNewRoom ? "กดอีกครั้ง: สร้างรอบใหม่ (QR และรหัสเดิมจะใช้ไม่ได้)" : sync.hasSession ? "สร้างรอบใหม่" : "สร้างรอบ"}
          </button>
          <button type="button" disabled={!sync.hasSession} onClick={() => void sync.uploadLibrary()}>
            อัปโหลดรายชื่อเพลง
          </button>
        </div>
        {sync.config.joinCode && (
          <p className="set-join">
            รหัสเข้าร่วม <b>{sync.config.joinCode}</b>
          </p>
        )}
        <div className="set-guest-rules">
          <label>
            แขกขอเพลงค้างได้คนละ (เพลง)
            <span className="set-inline">
              <input
                type="number"
                min={1}
                max={20}
                value={guestLimit}
                onChange={(event) => setGuestLimit(event.target.value)}
              />
              <button
                type="button"
                disabled={Number(guestLimit) === sync.config.guestLimit && sync.hasSession}
                onClick={() => {
                  // 1-20, whatever was typed (an empty box keeps the current limit).
                  const typed = Math.round(Number(guestLimit));
                  const limit = Number.isFinite(typed) && typed > 0 ? Math.min(20, typed) : sync.config.guestLimit;
                  setGuestLimit(String(limit));
                  void sync.saveGuestRules(limit);
                }}
              >
                บันทึก
              </button>
            </span>
            <small className="set-note">เกินแล้วมือถือจะบอกให้รอเพลงตัวเองได้ร้องก่อน แขกยกเลิกเพลงตัวเองได้</small>
          </label>
          <label>
            PIN ผู้ดูแล (ตัวเลข 4–8 หลัก) {sync.config.adminPinSet ? "(ตั้งแล้ว)" : "(ยังไม่ได้ตั้ง)"}
            <span className="set-inline">
              <input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={8}
                placeholder="เช่น 2570"
                value={pin}
                onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 8))}
              />
              <button
                type="button"
                disabled={!sync.hasSession || pin.length < 4}
                onClick={() =>
                  void sync.saveGuestRules(Number(guestLimit) || sync.config.guestLimit, pin).then((ok) => {
                    if (ok) setPin("");
                  })
                }
              >
                ตั้ง PIN
              </button>
              {sync.config.adminPinSet && (
                <button
                  type="button"
                  disabled={!sync.hasSession}
                  onClick={() => void sync.saveGuestRules(Number(guestLimit) || sync.config.guestLimit, null)}
                >
                  ลบ PIN
                </button>
              )}
            </span>
            <small className="set-note">
              {adminUrl
                ? `ผู้ดูแลสแกน QR นี้ หรือเปิด ${adminUrl} แล้วใส่ PIN เพื่อจัดคิวจากมือถือ`
                : "สร้างรอบก่อน แล้วผู้ดูแลใส่ PIN ในหน้าผู้ดูแลบนมือถือเพื่อจัดคิว"}
            </small>
          </label>
          {adminUrl && (
            <span className="admin-qr" aria-label="QR หน้าผู้ดูแล">
              <QRCodeSVG value={adminUrl} size={160} marginSize={1} />
            </span>
          )}
        </div>
        <p className="set-note" role="status" aria-live="polite">{sync.status}</p>
      </Fold>

      <Fold id="shortcuts" title="คีย์ลัด">
        <dl className="shortcuts">
          {SHORTCUTS.map(([key, text]) => (
            <div key={key}>
              <dt>
                <kbd>{key}</kbd>
              </dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <p className="set-note">ใช้ได้เมื่อไม่ได้พิมพ์อยู่ในช่องข้อความ</p>
      </Fold>
    </section>
  );
}
