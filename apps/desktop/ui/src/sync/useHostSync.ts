// React integration for the LAN hub sync client. All failure paths are
// swallowed into a visible offline flag; local playback is never touched.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { QueueItem, SongEntry } from "../useQueue";
import {
  buildCatalog,
  buildSnapshot,
  applyHostCommand,
  snapshotSignature,
  type Snapshot,
} from "./pure";
import {
  createHostSession,
  pushPlaybackStatus,
  pushSnapshot,
  runHostCommandSync,
  runPendingSync,
  uploadCatalog,
} from "./loop";
import { putGuestRules, type GuestControl } from "./api";
import type { HostSetting, HostSettingsSnapshot } from "./settings";
import {
  clampLimit,
  hasSession,
  loadSyncConfig,
  saveSyncConfig,
  type SyncConfig,
} from "./config";

export type PlaybackStatus =
  | "Preparing"
  | "Ready"
  | "Playing"
  | "Completed"
  | "Failed";

type Accessors = {
  getQueue: () => QueueItem[];
  getNowPlaying: () => QueueItem | null;
  enqueue: (items: QueueItem[]) => void;
  updateQueue: (change: (items: QueueItem[]) => QueueItem[]) => void;
  advance: () => void;
  /** A guest paused, resumed or toggled the guide melody of their own song. */
  guestControl: (action: Exclude<GuestControl, "end" | "key">) => void;
  /** A guest changed the key of their song that plays now. */
  guestKey: (pitch: number) => void;
  /** A tablet admin changed a setting (G7). */
  applySetting: (setting: HostSetting) => void;
  /** Current settings for the snapshot, so the tablet shows the real state. */
  getSettings: () => HostSettingsSnapshot;
};

const ADMIN_PIN_KEY = "sync.adminPin";

/** A short hash of the playable songs' ids, titles and artists ("" for none). */
function libraryFingerprint(songs: SongEntry[]): string {
  let hash = 0x811c9dc5;
  let count = 0;
  for (const song of songs) {
    if (!song.playable) continue;
    count += 1;
    const text = `${song.folder}/${song.id}\u0000${song.title}\u0000${song.artist}\u0001`;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
  }
  return count === 0 ? "" : `${count}:${(hash >>> 0).toString(16)}`;
}

export function useHostSync(songs: SongEntry[], accessors: Accessors) {
  const [config, setConfigState] = useState<SyncConfig>(() => loadSyncConfig());
  const [online, setOnline] = useState(true);
  const [status, setStatus] = useState("");
  const configRef = useRef(config);
  const onlineRef = useRef(true);
  const songsRef = useRef(songs);
  const accessorsRef = useRef(accessors);
  const catalog = useMemo(() => buildCatalog(songs), [songs]);
  const catalogRef = useRef(catalog);
  const commandAfterRef = useRef(0);
  const appliedCommandsRef = useRef(new Set<number>());
  const commandSessionRef = useRef("");

  configRef.current = config;
  songsRef.current = songs;
  accessorsRef.current = accessors;
  catalogRef.current = catalog;

  const setOnlineState = useCallback((value: boolean) => {
    if (onlineRef.current === value) return;
    onlineRef.current = value;
    setOnline(value);
  }, []);

  // Poll Pending requests every 2 seconds while a session is configured.
  useEffect(() => {
    let cancelled = false;
    let busy = false;

    async function tick() {
      const cfg = configRef.current;
      if (cancelled || busy || !hasSession(cfg)) return;
      busy = true;
      try {
        const queue = accessorsRef.current.getQueue();
        const existing = new Set(
          queue
            .map((item) => item.requestId)
            .filter((id): id is string => !!id),
        );
        const result = await runPendingSync(cfg, catalogRef.current, existing);
        if (cancelled) return;
        if (result.enqueue.length > 0) {
          accessorsRef.current.enqueue(result.enqueue);
        }
        setOnlineState(result.online);
      } finally {
        busy = false;
      }
    }

    const timer = window.setInterval(() => void tick(), 2000);
    void tick();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [setOnlineState]);

  // Commands (key, volume, pause, skip) on their own, faster: a singer waits for these.
  useEffect(() => {
    let cancelled = false;
    let busy = false;

    async function tick() {
      const cfg = configRef.current;
      if (cancelled || busy || !hasSession(cfg)) return;
      busy = true;
      try {
        const sessionKey = `${cfg.backendUrl}\u0000${cfg.joinCode}\u0000${cfg.hostToken}`;
        if (commandSessionRef.current !== sessionKey) {
          commandSessionRef.current = sessionKey;
          commandAfterRef.current = 0;
          appliedCommandsRef.current.clear();
        }
        const commands = await runHostCommandSync(
          cfg,
          commandAfterRef.current,
          appliedCommandsRef.current,
          (command) => {
            const current = accessorsRef.current;
            const applied = applyHostCommand(
              command,
              current.getQueue(),
              current.getNowPlaying(),
            );
            if (applied.queue !== current.getQueue()) {
              current.updateQueue(() => applied.queue);
            }
            if (applied.guestKey !== undefined) current.guestKey(applied.guestKey);
            if (applied.guest) current.guestControl(applied.guest);
            if (applied.setting) current.applySetting(applied.setting);
            if (applied.advance) current.advance();
          },
        );
        commandAfterRef.current = commands.after;
        if (!cancelled && !commands.online) setOnlineState(false);
      } finally {
        busy = false;
      }
    }

    const timer = window.setInterval(() => void tick(), 700);
    void tick();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [setOnlineState]);

  // Push the snapshot 200ms after a change, plus a 15s heartbeat.
  useEffect(() => {
    let busy = false;
    let lastSig = "";
    let lastPushed = "";
    let changedAt = Date.now();
    let lastPushAt = Date.now();
    let localVersion = 0;

    async function tick() {
      const cfg = configRef.current;
      if (busy || !hasSession(cfg)) return;
      const queue = accessorsRef.current.getQueue();
      const nowPlaying = accessorsRef.current.getNowPlaying();
      const snapshot = buildSnapshot(queue, nowPlaying, localVersion, accessorsRef.current.getSettings());
      const sig = snapshotSignature(snapshot);
      const ts = Date.now();
      if (sig !== lastSig) {
        lastSig = sig;
        changedAt = ts;
      }
      const changedDue = sig !== lastPushed && ts - changedAt >= 200;
      const heartbeatDue = ts - lastPushAt >= 15000;
      if (!changedDue && !heartbeatDue) return;

      busy = true;
      const toSend: Snapshot = { ...snapshot };
      localVersion = snapshot.queue_version + 1;
      const ok = await pushSnapshot(cfg, toSend);
      busy = false;
      lastPushed = sig;
      lastPushAt = Date.now();
      setOnlineState(ok);
    }

    const timer = window.setInterval(() => void tick(), 200);
    return () => window.clearInterval(timer);
  }, [setOnlineState]);

  // Playback status must reach the server in order, so chain the PATCHes.
  const playbackChain = useRef<Promise<void>>(Promise.resolve());
  const notifyPlayback = useCallback(
    (statusValue: PlaybackStatus, requestId?: string | null) => {
      if (!requestId) return;
      const cfg = configRef.current;
      if (!hasSession(cfg)) return;
      playbackChain.current = playbackChain.current
        .then(async () => {
          const ok = await pushPlaybackStatus(cfg, requestId, statusValue);
          setOnlineState(ok);
        })
        .catch(() => undefined);
    },
    [setOnlineState],
  );

  const updateConfig = useCallback((patch: Partial<SyncConfig>) => {
    const next = saveSyncConfig(patch);
    configRef.current = next;
    setConfigState(next);
  }, []);

  const createSession = useCallback(async () => {
    const cfg = configRef.current;
    setStatus("กำลังสร้างรอบ...");
    const result = await createHostSession(cfg.backendUrl, "");
    if (result.ok && result.joinCode && result.hostToken) {
      // A new room starts with the default limit and no admin PIN.
      updateConfig({ joinCode: result.joinCode, hostToken: result.hostToken, adminPinSet: false });
      void putGuestRules(cfg.backendUrl, result.hostToken, result.joinCode, {
        request_limit: configRef.current.guestLimit,
      }).catch(() => undefined);
      setOnlineState(true);
      setStatus(`สร้างรอบแล้ว รหัสเข้าร่วม: ${result.joinCode}`);
      return true;
    }
    setStatus(result.error ?? "สร้างรอบไม่สำเร็จ");
    setOnlineState(false);
    return false;
  }, [updateConfig, setOnlineState]);

  // No room yet: make one on its own, so the join QR is on screen from the
  // start. Retries every 20 seconds while the server can't be reached.
  const hasRoom = hasSession(config);
  const backendUrl = config.backendUrl;
  useEffect(() => {
    if (hasRoom || !backendUrl) return;
    let stopped = false;
    const attempt = async () => {
      if (stopped || hasSession(configRef.current)) return;
      await createSession();
    };
    void attempt();
    const timer = window.setInterval(() => void attempt(), 20_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [hasRoom, backendUrl, createSession]);

  const uploadLibrary = useCallback(async () => {
    const cfg = configRef.current;
    if (!hasSession(cfg)) {
      setStatus("สร้างรอบก่อนอัปโหลดรายชื่อเพลง");
      return false;
    }
    setStatus("กำลังอัปโหลดรายชื่อเพลง...");
    const result = await uploadCatalog(cfg, songsRef.current);
    if (result.ok) {
      setOnlineState(true);
      setStatus("อัปโหลดรายชื่อเพลงแล้ว");
    } else {
      setOnlineState(false);
      setStatus(result.error ?? "อัปโหลดไม่สำเร็จ");
    }
    return result.ok;
  }, [setOnlineState]);

  // Send the song list only when it changed since the last good upload. The
  // server keeps one library for every room, so a new room needs no resend.
  const joinCode = config.joinCode;
  const fingerprint = useMemo(() => libraryFingerprint(songs), [songs]);
  useEffect(() => {
    if (!hasRoom || !fingerprint) return;
    const mark = `${config.backendUrl}|${fingerprint}`;
    if (localStorage.getItem("sync.libraryUploaded") === mark) return;
    void uploadLibrary().then((ok) => {
      if (ok) localStorage.setItem("sync.libraryUploaded", mark);
    });
  }, [hasRoom, fingerprint, config.backendUrl, uploadLibrary]);

  /**
   * Sends the guest request limit and, when `pin` is given, the admin PIN
   * (`null` removes it). Only whether a PIN is set is remembered locally.
   */
  const saveGuestRules = useCallback(
    async (limit: number, pin?: string | null) => {
      const cfg = configRef.current;
      const requestLimit = clampLimit(limit);
      if (!hasSession(cfg)) {
        updateConfig({ guestLimit: requestLimit });
        setStatus("บันทึกแล้ว จะส่งให้ระบบขอเพลงเมื่อสร้างรอบ");
        return false;
      }
      const rules: { request_limit: number; admin_pin?: string | null } = { request_limit: requestLimit };
      if (pin !== undefined) rules.admin_pin = pin;
      // Kept on this computer only, so every new room gets the same PIN.
      if (pin) localStorage.setItem(ADMIN_PIN_KEY, pin);
      else if (pin === null) localStorage.removeItem(ADMIN_PIN_KEY);
      try {
        const result = await putGuestRules(cfg.backendUrl, cfg.hostToken, cfg.joinCode, rules);
        if (result.ok && result.data) {
          updateConfig({ guestLimit: result.data.request_limit, adminPinSet: result.data.admin_pin_set });
          setOnlineState(true);
          setStatus(
            pin === undefined
              ? `แขกขอค้างได้คนละ ${result.data.request_limit} เพลง`
              : pin === null
                ? "ลบ PIN ผู้ดูแลแล้ว มือถือที่เข้าไว้ถูกออกจากระบบ"
                : "ตั้ง PIN ผู้ดูแลแล้ว มือถือที่เข้าไว้ก่อนหน้าต้องใส่ PIN ใหม่",
          );
          return true;
        }
        setStatus(`บันทึกกติกาไม่สำเร็จ (${result.status})`);
      } catch {
        setStatus("บันทึกกติกาไม่สำเร็จ เชื่อมต่อระบบขอเพลงไม่ได้");
      }
      setOnlineState(false);
      return false;
    },
    [updateConfig, setOnlineState],
  );

  // A room without the PIN this computer remembers gets it, e.g. a new room.
  const pinSet = config.adminPinSet;
  const guestLimit = config.guestLimit;
  useEffect(() => {
    const pin = localStorage.getItem(ADMIN_PIN_KEY);
    if (!hasRoom || pinSet || !pin) return;
    void saveGuestRules(guestLimit, pin);
  }, [hasRoom, joinCode, pinSet, guestLimit, saveGuestRules]);

  return {
    config,
    online,
    status,
    hasSession: hasSession(config),
    updateConfig,
    createSession,
    uploadLibrary,
    notifyPlayback,
    saveGuestRules,
  };
}
