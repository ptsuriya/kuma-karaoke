// Persisted sync settings. The host token is only ever read from and written
// to localStorage — never logged, never put in an event payload.
export type SyncConfig = {
  backendUrl: string;
  guestBaseUrl: string;
  joinCode: string;
  hostToken: string;
  /** Songs each guest may have waiting (G5); sent to the backend. */
  guestLimit: number;
  /** Whether an admin PIN is set. The PIN itself is never stored here. */
  adminPinSet: boolean;
};

const KEYS = {
  backendUrl: "sync.backendUrl",
  guestBaseUrl: "sync.guestBaseUrl",
  joinCode: "sync.joinCode",
  hostToken: "sync.hostToken",
  guestLimit: "sync.guestLimit",
  adminPinSet: "sync.adminPinSet",
} as const;

const isBrowser = typeof localStorage !== "undefined";

export const DEFAULT_BACKEND_URL = "https://karaoke.kumadesign.dev";
export const DEFAULT_GUEST_BASE_URL = "https://karaoke.kumadesign.dev/guest/";
// Earlier builds saved this placeholder; treat it as unset so the hosted server is used.
const LEGACY_BACKEND_URL = "http://localhost:8000";

export function loadSyncConfig(): SyncConfig {
  const read = (key: string) => (isBrowser ? localStorage.getItem(key) ?? "" : "");
  return {
    backendUrl: pick(read(KEYS.backendUrl), LEGACY_BACKEND_URL) || DEFAULT_BACKEND_URL,
    guestBaseUrl: read(KEYS.guestBaseUrl) || DEFAULT_GUEST_BASE_URL,
    joinCode: read(KEYS.joinCode),
    hostToken: read(KEYS.hostToken),
    guestLimit: clampLimit(Number(read(KEYS.guestLimit) || 3)),
    adminPinSet: read(KEYS.adminPinSet) === "1",
  };
}

export function saveSyncConfig(patch: Partial<SyncConfig>): SyncConfig {
  const next = { ...loadSyncConfig(), ...patch };
  if (isBrowser) {
    localStorage.setItem(KEYS.backendUrl, next.backendUrl);
    localStorage.setItem(KEYS.guestBaseUrl, next.guestBaseUrl);
    localStorage.setItem(KEYS.joinCode, next.joinCode);
    localStorage.setItem(KEYS.hostToken, next.hostToken);
    localStorage.setItem(KEYS.guestLimit, String(next.guestLimit));
    localStorage.setItem(KEYS.adminPinSet, next.adminPinSet ? "1" : "0");
  }
  return next;
}

/** 1-20 songs per guest, as the backend accepts. */
export function clampLimit(value: number): number {
  return Number.isFinite(value) ? Math.min(20, Math.max(1, Math.round(value))) : 3;
}

export function hasSession(config: SyncConfig): boolean {
  return Boolean(config.backendUrl && config.joinCode && config.hostToken);
}

/** The QR/TV overlay encodes this base + join code (used by T-H2). */
export function guestJoinUrl(config: SyncConfig): string {
  if (!config.guestBaseUrl || !config.joinCode) return "";
  return `${config.guestBaseUrl.replace(/\/+$/, "")}#/j/${config.joinCode}`;
}

function pick(value: string, legacy: string): string {
  return value === legacy ? "" : value;
}
