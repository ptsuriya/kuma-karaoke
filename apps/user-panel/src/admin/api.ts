export type AdminCommand =
  | { type: 'skip'; expectedQueueVersion: number }
  | { type: 'remove'; requestId: string; expectedQueueVersion: number }
  | { type: 'move'; requestId: string; toIndex: number; expectedQueueVersion: number }
  | { type: 'setting'; key: string; value: SettingValue; expectedQueueVersion: number }

export type SettingValue = number | boolean | string | null

/** Exact body shape accepted by POST /api/sessions/{code}/commands. */
export function commandBody(command: AdminCommand): Record<string, unknown> {
  if (command.type === 'setting') {
    return {
      type: 'setting',
      request_id: null,
      to_index: null,
      expected_queue_version: command.expectedQueueVersion,
      payload: { key: command.key, value: command.value },
    }
  }
  return {
    type: command.type,
    request_id: command.type === 'skip' ? null : command.requestId,
    to_index: command.type === 'move' ? command.toIndex : null,
    expected_queue_version: command.expectedQueueVersion,
  }
}

export class AdminApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export interface SendHostCommandInput {
  code: string
  token: string
  command: AdminCommand
}

/**
 * Sends a host command. The token is only ever placed in this app's own
 * Authorization header; it is never put in a URL, query string or body.
 */
export async function sendHostCommand(input: SendHostCommandInput): Promise<void> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(input.code)}/commands`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${input.token}`,
    },
    body: JSON.stringify(commandBody(input.command)),
  })
  if (res.status === 200 || res.status === 201) return
  throw new AdminApiError(res.status, `command ${res.status}`)
}

const ADMIN_TOKEN_KEY = 'kuma.adminToken.'

/** An admin token this tab got from the PIN; kept for the tab only, never in a URL. */
export function loadAdminToken(code: string): string | null {
  try {
    return sessionStorage.getItem(ADMIN_TOKEN_KEY + code)
  } catch {
    return null
  }
}

export function saveAdminToken(code: string, token: string | null): void {
  try {
    if (token) sessionStorage.setItem(ADMIN_TOKEN_KEY + code, token)
    else sessionStorage.removeItem(ADMIN_TOKEN_KEY + code)
  } catch {
    // private mode: the token lives only in memory
  }
}

/** Trades the host's 4-digit admin PIN for a 12-hour admin token (G5). */
export async function adminLogin(code: string, pin: string): Promise<string> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(code)}/admin-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ pin }),
  })
  let data: { token?: unknown; message?: unknown } = {}
  try {
    data = (await res.json()) as typeof data
  } catch {
    // no JSON body
  }
  if (res.ok && typeof data.token === 'string') return data.token
  throw new AdminApiError(res.status, typeof data.message === 'string' ? data.message : 'เข้าสู่ระบบไม่สำเร็จ')
}
