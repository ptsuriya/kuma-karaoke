// The host's handle on a YouTube clip that plays in the TV stage window.
// Same shape as the IFrame API player, so the host drives it the same way:
// calls become `stage-command` events, and the clock comes from the
// stage's `time` reports.
import type { YouTubeController } from "../youtube";
import { emitStage } from "./bus";

export class RemoteYouTube implements YouTubeController {
  private current = 0;
  private duration = 0;
  private state = -1;
  private reportedAt = performance.now();
  private rate = 1;

  constructor(
    readonly run: number,
    private rates: number[] = [1],
  ) {}

  /** Applies a `time` report from the stage window. */
  update(current: number, duration: number, state: number, rate?: number, rates?: number[]) {
    this.current = current;
    this.duration = duration;
    this.state = state;
    this.reportedAt = performance.now();
    if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) this.rate = rate;
    if (Array.isArray(rates) && rates.length > 0) this.rates = rates;
  }

  setPlaying(playing: boolean) {
    this.current = this.getCurrentTime();
    this.reportedAt = performance.now();
    this.state = playing ? 1 : 2;
  }

  destroy() {}

  setVolume(value: number) {
    emitStage("stage-command", { type: "volume", run: this.run, value });
  }

  pauseVideo() {
    this.setPlaying(false);
    emitStage("stage-command", { type: "pause", run: this.run });
  }

  playVideo() {
    emitStage("stage-command", { type: "play", run: this.run });
  }

  seekTo(seconds: number) {
    this.current = seconds;
    this.reportedAt = performance.now();
    emitStage("stage-command", { type: "seek", run: this.run, seconds });
  }

  getAvailablePlaybackRates() {
    return this.rates;
  }

  /** The rate last reported, or just asked for. */
  getPlaybackRate() {
    return this.rate;
  }

  setPlaybackRate(rate: number) {
    this.current = this.getCurrentTime();
    this.reportedAt = performance.now();
    this.rate = rate;
    emitStage("stage-command", { type: "rate", run: this.run, rate });
  }

  /** The last report, moved on by the time since while the clip plays. */
  getCurrentTime() {
    if (this.state !== 1) return this.current;
    const since = ((performance.now() - this.reportedAt) / 1000) * this.rate;

    return this.duration > 0 ? Math.min(this.duration, this.current + since) : this.current + since;
  }

  getDuration() {
    return this.duration;
  }

  getPlayerState() {
    return this.state;
  }
}
