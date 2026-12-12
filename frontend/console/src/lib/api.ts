const API_BASE: string = import.meta.env.VITE_API_URL ?? ''

/** One row of the B4 outbox, joined with the holder and the claim's current status for display. */
export interface NotificationRow {
  id: number
  claim_id: string
  to_role: 'customer' | 'ops_lead'
  template: string
  payload: string
  created_at: string
  holder_first_name: string
  claim_status: string
}

/** Only the queue fields the rejection strip needs. */
export interface QueueClaim {
  claim_id: string
  status: string
  holder_first_name: string
  reg_no: string
}

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_BASE}/api${path}`, {
      headers: { 'Content-Type': 'application/json' },
      ...init,
    })
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach ClaimDesk right now. Check your connection and try again.')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } }).error
    throw new ApiError(res.status, err?.code ?? 'UNKNOWN', err?.message ?? 'Something went wrong. Please try again.')
  }
  return body as T
}

export const api = {
  /** The desk-wide B4 outbox feed, newest first. */
  notificationFeed: () => request<{ notifications: NotificationRow[] }>('/notifications'),
  /** Runs the B5 SLA job as of right now — the server stamps IST, everything is audited. */
  runSla: () =>
    request<{ actions: { claim_id: string; action: string }[] }>('/admin/run-sla', { method: 'POST', body: JSON.stringify({}) }),
  /** Claims in REJECT_RECOMMENDED — B4 deliberately sends them nothing until a human confirms. */
  rejectRecommended: () => request<{ claims: QueueClaim[] }>('/claims?status=REJECT_RECOMMENDED'),
}
