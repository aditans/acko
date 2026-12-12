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
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(API_BASE + path, init)
  if (!res.ok) {
    let message = `Request failed (${res.status})`
    try {
      const body = (await res.json()) as { error?: { message?: string } }
      if (body.error?.message) message = body.error.message
    } catch {
      // not JSON — keep the fallback message
    }
    throw new ApiError(res.status, message)
  }
  return (await res.json()) as T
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
