// Network-facing orchestration for the LAN hub sync client. The decision
// logic lives in ./pure; this file only wires it to the API and handles the
// version-conflict retry the backend requires.
import * as api from "./api";
import type { HostCommand } from "./api";
import type { SyncConfig } from "./config";
import {
  buildLibraryChunks,
  parseHostCommand,
  resolveRequest,
  shouldRetryConflict,
  type GuestRequest,
  type Snapshot,
} from "./pure";
import type { QueueItem, SongEntry } from "../useQueue";

type Endpoint = Pick<SyncConfig, "backendUrl" | "joinCode" | "hostToken">;

async function currentVersion(endpoint: Endpoint): Promise<number | null> {
  const res = await api.getSession(endpoint.backendUrl, endpoint.joinCode);
  if (!res.ok || !res.data) return null;
  const version = res.data.queue_version;
  return typeof version === "number" ? version : 0;
}

type Transition = { ok: boolean; version: number };

async function transitionWithRetry(
  endpoint: Endpoint,
  requestId: string,
  status: string,
  startVersion: number,
): Promise<Transition> {
  let version = startVersion;
  let attempt = 0;
  for (;;) {
    const res = await api.patchRequestStatus(
      endpoint.backendUrl,
      endpoint.hostToken,
      endpoint.joinCode,
      requestId,
      status,
      version,
    );
    if (res.ok) return { ok: true, version };
    if (!shouldRetryConflict(res.status, attempt)) {
      return { ok: false, version };
    }
    const next = await currentVersion(endpoint);
    if (next === null) return { ok: false, version };
    version = next;
    attempt += 1;
  }
}

async function rejectRequest(
  endpoint: Endpoint,
  request: GuestRequest,
  reason: string,
  version: number,
): Promise<boolean> {
  const res = await api.patchRequestStatus(
    endpoint.backendUrl,
    endpoint.hostToken,
    endpoint.joinCode,
    request.id,
    "Cancelled",
    version,
    reason,
  );
  return res.ok;
}

export type PendingResult = { enqueue: QueueItem[]; online: boolean };

export type CommandResult = { after: number; online: boolean };

type ApplyHostCommand = (command: HostCommand) => void;

/**
 * One polling pass for host commands. A command is only advanced past after
 * its local action and server ack both succeed. Applied-but-unacked command
 * ids are remembered so an ack retry cannot skip/play twice after a network
 * drop.
 */
export async function runHostCommandSync(
  endpoint: Endpoint,
  after: number,
  applied: Set<number>,
  apply: ApplyHostCommand,
): Promise<CommandResult> {
  let cursor = after;
  try {
    const pending = await api.listHostCommands(
      endpoint.backendUrl,
      endpoint.hostToken,
      endpoint.joinCode,
      cursor,
    );
    if (!pending.ok || !Array.isArray(pending.data)) {
      return { after: cursor, online: false };
    }

    for (const raw of pending.data) {
      const command = parseHostCommand(raw);
      // One this version does not know must not hold up the ones behind it.
      const id = command?.id ?? (raw as { id?: unknown } | null)?.id;
      if (typeof id !== "number") return { after: cursor, online: false };

      if (command && !applied.has(command.id)) {
        apply(command);
        applied.add(command.id);
      }

      const ack = await api.ackHostCommand(
        endpoint.backendUrl,
        endpoint.hostToken,
        endpoint.joinCode,
        id,
      );
      if (!ack.ok) return { after: cursor, online: false };
      applied.delete(id);
      cursor = id;
    }

    return { after: cursor, online: true };
  } catch {
    return { after: cursor, online: false };
  }
}

/**
 * One polling pass: fetch Pending requests, resolve them against the local
 * catalog, append the playable ones to the queue, and advance each request's
 * status. Returns the items to enqueue even when a later PATCH failed, so a
 * mid-pass network drop never loses a request the host could still play.
 */
export async function runPendingSync(
  endpoint: Endpoint,
  catalog: Map<string, SongEntry>,
  existingRequestIds: Set<string>,
): Promise<PendingResult> {
  const enqueue: QueueItem[] = [];
  const seen = new Set(existingRequestIds);

  try {
    const version = await currentVersion(endpoint);
    if (version === null) return { enqueue, online: false };

    const pending = await api.listPendingRequests(
      endpoint.backendUrl,
      endpoint.hostToken,
      endpoint.joinCode,
    );
    if (!pending.ok || !Array.isArray(pending.data)) {
      return { enqueue, online: false };
    }

    let online = true;
    for (const request of pending.data) {
      if (!request.id || seen.has(request.id)) continue;
      // Don't cancel MIDI requests just because the catalog hasn't loaded yet.
      if (request.media_source === "midi" && catalog.size === 0) continue;

      const resolution = resolveRequest(request, catalog);
      if (resolution.kind === "cancel") {
        if (!(await rejectRequest(endpoint, request, resolution.reason, version))) {
          online = false;
        }
        seen.add(request.id);
        continue;
      }

      enqueue.push(resolution.item);
      seen.add(request.id);

      const accepted = await transitionWithRetry(
        endpoint,
        request.id,
        "Accepted",
        version,
      );
      if (!accepted.ok) {
        online = false;
        continue;
      }
      const queued = await transitionWithRetry(
        endpoint,
        request.id,
        "Queued",
        accepted.version,
      );
      if (!queued.ok) online = false;
    }

    return { enqueue, online };
  } catch {
    return { enqueue, online: false };
  }
}

/** Applies one playback-status transition for a request, ignoring failures. */
export async function pushPlaybackStatus(
  endpoint: Endpoint,
  requestId: string,
  status: string,
): Promise<boolean> {
  try {
    const version = await currentVersion(endpoint);
    if (version === null) return false;
    const result = await transitionWithRetry(endpoint, requestId, status, version);
    return result.ok;
  } catch {
    return false;
  }
}

export async function pushSnapshot(
  endpoint: Endpoint,
  snapshot: Snapshot,
): Promise<boolean> {
  try {
    const res = await api.putSnapshot(
      endpoint.backendUrl,
      endpoint.hostToken,
      endpoint.joinCode,
      snapshot,
    );
    return res.ok;
  } catch {
    return false;
  }
}

export type UploadResult = { ok: boolean; error?: string };

export async function uploadCatalog(
  endpoint: Endpoint,
  songs: SongEntry[],
): Promise<UploadResult> {
  const chunks = buildLibraryChunks(newUuid(), songs);
  if (chunks.length === 0) {
    return { ok: false, error: "ไม่มีเพลงที่เล่นได้ให้อัปโหลด" };
  }
  try {
    for (const chunk of chunks) {
      const res = await api.putLibraryChunk(
        endpoint.backendUrl,
        endpoint.hostToken,
        endpoint.joinCode,
        chunk,
      );
      if (!res.ok) {
        return { ok: false, error: `อัปโหลดไม่สำเร็จ (${res.status})` };
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้" };
  }
}

export type CreateResult = {
  ok: boolean;
  joinCode?: string;
  hostToken?: string;
  error?: string;
};

export async function createHostSession(
  backendUrl: string,
  hostDeviceId: string,
): Promise<CreateResult> {
  try {
    const res = await api.createSession(backendUrl, hostDeviceId);
    if (!res.ok || !res.data?.join_code || !res.data.host_token) {
      return { ok: false, error: `สร้างรอบไม่สำเร็จ (${res.status})` };
    }
    return {
      ok: true,
      joinCode: res.data.join_code,
      hostToken: res.data.host_token,
    };
  } catch {
    return { ok: false, error: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้" };
  }
}

function newUuid(): string {
  const c = crypto as Crypto & { randomUUID?: () => string };
  if (typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
