import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { guestJoinUrl, loadSyncConfig, type SyncConfig } from "../sync/config";
import { label, type QueueItem } from "../useQueue";

// The queue lives in localStorage (written by useQueue), so the overlay can be
// self-contained without threading new props through App.tsx.
function readQueue(): QueueItem[] {
  try {
    const value = JSON.parse(localStorage.getItem("queue") ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function singerName(item: QueueItem): string {
  return item.singerName?.trim() || "ในเครื่อง";
}

export function TvOverlay({ onClose }: { onClose: () => void }) {
  const [config, setConfig] = useState<SyncConfig>(() => loadSyncConfig());
  const [queue, setQueue] = useState<QueueItem[]>(readQueue);

  useEffect(() => {
    const refresh = () => {
      setConfig(loadSyncConfig());
      setQueue(readQueue());
    };
    refresh();
    const timer = window.setInterval(refresh, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const joinUrl = guestJoinUrl(config);
  const upNext = queue.slice(0, 3);

  return (
    <div className="tv-overlay" role="dialog" aria-label="โหมดทีวี">
      <button type="button" className="tv-close" onClick={onClose}>
        ปิดโหมดทีวี (Q)
      </button>

      <div className="tv-card">
        <h1>สแกน QR เพื่อขอเพลง</h1>
        {joinUrl ? (
          <>
            <div className="tv-qr">
              <QRCodeSVG value={joinUrl} size={320} marginSize={2} />
            </div>
            <p className="tv-code">{config.joinCode}</p>
            <p className="tv-url">{joinUrl}</p>
          </>
        ) : (
          <p className="tv-empty">ยังไม่มีรอบ – ไปที่ตั้งค่า แล้วกด "สร้างรอบ"</p>
        )}
      </div>

      <div className="tv-queue">
        <h2>คิวถัดไป</h2>
        {upNext.length === 0 ? (
          <p className="tv-empty">ยังไม่มีเพลงในคิว</p>
        ) : (
          <ol>
            {upNext.map((item, index) => (
              <li key={`${item.requestId ?? item.title}-${index}`}>
                <b>{index + 1}</b>
                <span className="tv-song">{label(item)}</span>
                <span className="tv-singer">{singerName(item)}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
