// Chrome slows the timers of a covered or hidden page to one a second, and to
// one a minute after five minutes. The console decides when the next song
// starts and fetches the guests' requests, and it is often behind another
// window, so its timers tick in a worker, which Chrome leaves alone.

const SOURCE = `
const timers = new Map();
onmessage = ({ data: [action, id, ms] }) => {
  if (action === "clear") { clearInterval(timers.get(id)); timers.delete(id); }
  else if (action === "every") timers.set(id, setInterval(() => postMessage(id), ms));
  else timers.set(id, setTimeout(() => { timers.delete(id); postMessage(id); }, ms));
};`;

export function keepTimersRunning() {
  const worker = new Worker(URL.createObjectURL(new Blob([SOURCE], { type: "text/javascript" })));
  const callbacks = new Map<number, { run: () => void; once: boolean }>();
  // Far from the browser's own ids, which libraries may still hold.
  let lastId = 1_000_000_000;

  worker.onmessage = ({ data: id }: MessageEvent<number>) => {
    const timer = callbacks.get(id);
    if (!timer) return;
    if (timer.once) callbacks.delete(id);
    timer.run();
  };
  const add = (once: boolean) => (handler: TimerHandler, ms = 0, ...args: unknown[]) => {
    const id = (lastId += 1);
    const run = typeof handler === "function" ? () => (handler as (...a: unknown[]) => void)(...args) : () => undefined;
    callbacks.set(id, { run, once });
    worker.postMessage([once ? "after" : "every", id, ms]);
    return id;
  };
  const browserClear = window.clearTimeout.bind(window);
  const clear = (id?: number) => {
    if (id === undefined) return;
    if (callbacks.delete(id)) worker.postMessage(["clear", id]);
    else browserClear(id);
  };
  window.setTimeout = add(true) as unknown as typeof window.setTimeout;
  window.setInterval = add(false) as unknown as typeof window.setInterval;
  window.clearTimeout = clear as typeof window.clearTimeout;
  window.clearInterval = clear as typeof window.clearInterval;
}
