// The little window of the desktop app while KUMA is open in Chrome.
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTheme } from "../theme";
import "../App.css";
import "./web.css";

export function EngineWindow() {
  useTheme();
  const [error, setError] = useState("");
  const run = (cmd: string, args = {}) => invoke(cmd, args).catch((reason) => setError(String(reason)));
  return (
    <main className="web-card">
      <h1>KUMA เปิดอยู่ใน Chrome</h1>
      <p>โปรแกรมนี้เล่นดนตรีอยู่เบื้องหลัง เปิดทิ้งไว้ตลอดงาน ปิดหน้าต่างนี้ได้ เพลงไม่หยุด</p>
      <button type="button" className="web-main" onClick={() => void run("open_web_ui")}>
        เปิดหน้า KUMA ใน Chrome
      </button>
      <button type="button" onClick={() => void run("set_web_mode", { on: false })}>
        กลับไปใช้แบบหน้าต่างเดิม
      </button>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
