// Starts KUMA in Chrome: connect to the desktop app, take over from any other
// console tab, bring the settings along, then draw the usual console.
import { useEffect, useState, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { bus, connect, engine, standInForTauri } from "./bridge";
import { prepareResume, type SoundingSong } from "./resume";
import { keepTimersRunning } from "./timers";
import { IS_STAGE_VIEW } from "../stage/bus";
import { START_EVENT } from "./mode";
import "../App.css";
import "./web.css";

function Notice(props: { title: string; text: string; action?: { label: string; run: () => void } }) {
  return (
    <main className="web-card">
      <h1>{props.title}</h1>
      <p>{props.text}</p>
      {props.action && (
        <button type="button" className="web-main" autoFocus onClick={props.action.run}>
          {props.action.label}
        </button>
      )}
    </main>
  );
}

/** Chrome plays a clip's sound only on a page that was clicked. */
async function soundAllowed() {
  if (navigator.userActivation?.hasBeenActive) return true;
  const probe = new AudioContext();
  await new Promise((resolve) => window.setTimeout(resolve, 250));
  const allowed = probe.state === "running";
  void probe.close();
  return allowed;
}

/** Asks for that one click, over a console that already runs underneath. */
function WithStart({ children }: { children: ReactNode }) {
  const [ask, setAsk] = useState(false);
  // The TV window always asks: only a click in it may fill the screen.
  useEffect(() => {
    if (IS_STAGE_VIEW) setAsk(!document.fullscreenElement);
    else void soundAllowed().then((allowed) => setAsk(!allowed));
  }, []);
  return (
    <>
      {children}
      {ask && (
        <div className="web-cover" role="dialog" aria-modal="true" aria-label="เริ่ม KUMA">
          <Notice
            title={IS_STAGE_VIEW ? "จอทีวี" : "KUMA Karaoke"}
            text={
              IS_STAGE_VIEW
                ? "ให้หน้าต่างนี้อยู่บนทีวี (ลากมาได้) แล้วกดปุ่มเพื่อขยายเต็มจอ"
                : "กดหนึ่งครั้ง เพื่อให้ Chrome ยอมเปิดเสียงคลิป"
            }
            action={{
              label: IS_STAGE_VIEW ? "เต็มจอ" : "เริ่ม",
              run: () => {
                setAsk(false);
                window.dispatchEvent(new Event(START_EVENT));
                if (IS_STAGE_VIEW) void document.documentElement.requestFullscreen().catch(() => undefined);
              },
            }}
          />
        </div>
      )}
    </>
  );
}

/** Only one console may run the queue: the newest tab gets it, the older one steps aside. */
async function becomeTheConsole(root: Root) {
  await new Promise<void>((ready) => {
    navigator.locks
      .request("kuma-console", { steal: true }, () => {
        ready();
        return new Promise(() => undefined);
      })
      .catch(() => window.location.replace("/?view=moved"));
  });
  root.render(<Notice title="KUMA Karaoke" text="กำลังเปิด…" />);
  // Let the older tab stop its clip and write its last state.
  await new Promise((resolve) => window.setTimeout(resolve, 400));
}

export async function startInBrowser(root: Root) {
  if (new URLSearchParams(window.location.search).get("view") === "moved") {
    root.render(
      <Notice
        title="KUMA ย้ายไปแท็บอื่นแล้ว"
        text="เปิดหน้าควบคุมได้ทีละแท็บ ปิดแท็บนี้ได้เลย"
        action={{ label: "ใช้แท็บนี้แทน", run: () => window.location.replace("/") }}
      />,
    );
    return;
  }

  keepTimersRunning();
  const lost = "เปิดโปรแกรม KUMA Karaoke ในเครื่องนี้ก่อน แล้วหน้านี้จะมาเอง";
  const waiting = window.setTimeout(() => root.render(<Notice title="รอโปรแกรม KUMA" text={lost} />), 800);
  await connect(() => {
    // The app went away with the song it played: start afresh when it is back.
    root.render(<Notice title="โปรแกรม KUMA ปิดไป" text={lost} />);
    void connect(() => undefined).then(() => window.location.reload());
  });
  window.clearTimeout(waiting);
  standInForTauri(IS_STAGE_VIEW);

  if (IS_STAGE_VIEW) {
    const { StageWindow } = await import("../stage/StageWindow");
    bus.listen("stage-close", () => window.close());
    // A console that was reloaded asks who is there.
    bus.listen("console-ready", () => bus.emit("stage-status", { type: "hello" }));
    window.addEventListener("pagehide", () => bus.emit("stage-closed", null));
    root.render(<WithStart><StageWindow /></WithStart>);
    return;
  }

  await becomeTheConsole(root);
  const handed = await engine<string | null>("take_ui_storage").catch(() => null);
  if (handed) {
    const values = JSON.parse(handed) as Record<string, string>;
    for (const [name, value] of Object.entries(values)) localStorage.setItem(name, value);
  }
  prepareResume(await engine<SoundingSong | null>("now_playing").catch(() => null));
  const { default: App } = await import("../App");
  root.render(<WithStart><App /></WithStart>);
}
