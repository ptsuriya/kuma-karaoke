// Typed wrappers over the Laravel host-sync endpoints (T-L2).
import { httpRequest, type HttpResult } from "./http";
import type { GuestRequest, LibraryChunk, Snapshot } from "./pure";

export type SessionInfo = {
  join_code: string;
  queue_version: number;
  host_token?: string;
};

export type CreateSessionResult = SessionInfo & { host_token: string };

export type PatchResult = {
  status: number;
  ok: boolean;
};

export type HostCommand = {
  id: number;
  type: "skip" | "remove" | "move";
  request_id: string | null;
  to_index: number | null;
  expected_queue_version: number;
};

const sessionPath = (code: string) =>
  `/api/sessions/${encodeURIComponent(code)}`;

export function createSession(
  baseUrl: string,
  hostDeviceId: string,
): Promise<HttpResult<CreateSessionResult>> {
  return httpRequest<CreateSessionResult>({
    baseUrl,
    path: "/api/sessions",
    method: "POST",
    body: { host_device_id: hostDeviceId || null },
  });
}

/** Public session read — used only to learn the current `queue_version`. */
export function getSession(
  baseUrl: string,
  code: string,
): Promise<HttpResult<SessionInfo>> {
  return httpRequest<SessionInfo>({ baseUrl, path: sessionPath(code) });
}

export function listPendingRequests(
  baseUrl: string,
  token: string,
  code: string,
): Promise<HttpResult<GuestRequest[]>> {
  return httpRequest<GuestRequest[]>({
    baseUrl,
    path: `${sessionPath(code)}/requests?status=Pending`,
    token,
  });
}

export function listHostCommands(
  baseUrl: string,
  token: string,
  code: string,
  after: number,
): Promise<HttpResult<unknown>> {
  return httpRequest<unknown>({
    baseUrl,
    path: `${sessionPath(code)}/commands?after=${encodeURIComponent(String(after))}`,
    token,
  });
}

export function ackHostCommand(
  baseUrl: string,
  token: string,
  code: string,
  commandId: number,
): Promise<HttpResult<unknown>> {
  return httpRequest<unknown>({
    baseUrl,
    token,
    method: "POST",
    path: `${sessionPath(code)}/commands/${encodeURIComponent(String(commandId))}/ack`,
  });
}

export function patchRequestStatus(
  baseUrl: string,
  token: string,
  code: string,
  requestId: string,
  status: string,
  expectedQueueVersion: number,
  reason?: string,
): Promise<HttpResult<unknown>> {
  return httpRequest<unknown>({
    baseUrl,
    token,
    method: "PATCH",
    path: `${sessionPath(code)}/requests/${encodeURIComponent(requestId)}`,
    body: {
      status,
      expected_queue_version: expectedQueueVersion,
      ...(reason ? { reason } : {}),
    },
  });
}

export function putSnapshot(
  baseUrl: string,
  token: string,
  code: string,
  snapshot: Snapshot,
): Promise<HttpResult<unknown>> {
  return httpRequest<unknown>({
    baseUrl,
    token,
    method: "PUT",
    path: `${sessionPath(code)}/snapshot`,
    body: snapshot,
  });
}

export function putLibraryChunk(
  baseUrl: string,
  token: string,
  code: string,
  chunk: LibraryChunk,
): Promise<HttpResult<unknown>> {
  return httpRequest<unknown>({
    baseUrl,
    token,
    method: "PUT",
    path: `${sessionPath(code)}/library`,
    body: chunk,
  });
}
