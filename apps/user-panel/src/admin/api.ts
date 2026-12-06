export type AdminCommand =
  | { type: 'skip'; expectedQueueVersion: number }
  | { type: 'remove'; requestId: string; expectedQueueVersion: number }
  | { type: 'move'; requestId: string; toIndex: number; expectedQueueVersion: number }

/** Exact body shape accepted by POST /api/sessions/{code}/commands. */
export function commandBody(command: AdminCommand): Record<string, unknown> {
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
