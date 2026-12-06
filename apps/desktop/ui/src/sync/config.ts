// Persisted sync settings. The host token is only ever read from and written
// to localStorage — never logged, never put in an event payload.
export type SyncConfig = {
  backendUrl: string;
  guestBaseUrl: string;
  joinCode: string;
  hostToken: string;
};

const KEYS = {
  backendUrl: "sync.backendUrl",
  guestBaseUrl: "sync.guestBaseUrl",
  joinCode: "sync.joinCode",
  hostToken: "sync.hostToken",
} as const;

const isBrowser = typeof localStorage !== "undefined";

export function loadSyncConfig(): SyncConfig {
  const read = (key: string) => (isBrowser ? localStorage.getItem(key) ?? "" : "");
  return {
    backendUrl: read(KEYS.backendUrl) || "http://localhost:8000",
    guestBaseUrl: read(KEYS.guestBaseUrl),
    joinCode: read(KEYS.joinCode),
    hostToken: read(KEYS.hostToken),
  };
}

export function saveSyncConfig(patch: Partial<SyncConfig>): SyncConfig {
  const next = { ...loadSyncConfig(), ...patch };
  if (isBrowser) {
    localStorage.setItem(KEYS.backendUrl, next.backendUrl);
    localStorage.setItem(KEYS.guestBaseUrl, next.guestBaseUrl);
    localStorage.setItem(KEYS.joinCode, next.joinCode);
    localStorage.setItem(KEYS.hostToken, next.hostToken);
  }
  return next;
}

export function hasSession(config: SyncConfig): boolean {
  return Boolean(config.backendUrl && config.joinCode && config.hostToken);
}

/** The QR/TV overlay encodes this base + join code (used by T-H2). */
export function guestJoinUrl(config: SyncConfig): string {
  if (!config.guestBaseUrl || !config.joinCode) return "";
  return `${config.guestBaseUrl.replace(/\/+$/, "")}#/j/${config.joinCode}`;
}
