const API_BASE: string = import.meta.env.VITE_API_URL ?? ''

export interface Garage {
  garage_id: string
  name: string
  city: string
  network: boolean
}

export interface Policy {
  policy_no: string
  holder_first_name: string
  city: string
  vehicle: { make_model: string; reg_no: string; first_registration_date: string }
  idv_inr: number
  start_date: string
  end_date: string
  zero_dep_addon: boolean
  ncb_percent: number
  base_od_premium_inr: number
}

export interface ClaimQueueItem {
  claim_id: string
  policy_no: string
  claim_type: string
  incident_date: string
  reported_at: string
  status: string
  status_updated_at: string
  reminders_sent: number
  approved_amount_inr: number | null
  estimated_payable_inr: number | null
  holder_first_name: string
  reg_no: string
  make_model: string
  garage_name: string
  garage_network: boolean
  flags: string[]
}

export interface ClaimEvent {
  id: number
  at: string
  actor: 'customer' | 'ops' | 'system' | 'agent'
  type: string
  detail: string
}

export interface ClaimNotification {
  id: number
  to_role: string
  template: string
  payload: string
  created_at: string
}

/** One uploaded document/image file, stored in the claims DB. PENDING until a
 *  human here confirms or rejects it. */
export interface ClaimFile {
  id: number
  claim_id: string
  doc_type: string
  file_name: string
  mime_type: string
  size_bytes: number
  status: 'PENDING' | 'CONFIRMED' | 'REJECTED'
  uploaded_at: string
  verified_at: string | null
  verified_by: string | null
  uploaded_by: 'customer' | 'garage'
  url: string
}

export interface GarageAssessment {
  id: number
  outcome: 'ESTIMATE_PROVIDED' | 'NEEDS_MORE_INFO'
  photo_assessment: 'MATCHES_DAMAGE' | 'NEEDS_MORE_PHOTOS' | 'NO_PHOTOS'
  note: string
  submitted_at: string
  estimate: { item: string; part_type: string; amount_inr: number }[]
}

export interface GarageReview {
  id: number
  claim_id: string
  garage_id: string
  garage_name: string
  garage_city: string
  status: 'PENDING' | 'ESTIMATE_SUBMITTED' | 'MORE_INFO_REQUESTED'
  sent_at: string
  updated_at: string
  assessments: GarageAssessment[]
}

/** An updated repair estimate (from the garage) offered to the customer, who
 *  chooses to go ahead or fall back to what they filed. */
export interface EstimateOffer {
  id: number
  claim_id: string
  assessment_id: number | null
  lines: { item: string; part_type: string; amount_inr: number }[]
  customer_total_inr: number
  proposed_total_inr: number
  proposed_payable_inr: number
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED'
  created_at: string
  decided_at: string | null
}

export interface ClaimDetail extends ClaimQueueItem {
  description: string
  declarations: { driver_had_valid_licence: boolean; alcohol_involved: boolean; commercial_use: boolean; cause: string }
  last_reminder_at: string | null
  ncb_decision: string | null
  policy: Policy | null
  garage: Garage & { city: string }
  documents: string[]
  files: ClaimFile[]
  garage_review: GarageReview | null
  estimate_offer: EstimateOffer | null
  estimate: { id: number; item: string; part_type: string; amount_inr: number }[]
  events: ClaimEvent[]
  notifications: ClaimNotification[]
  /** The Level 2 engine's latest word on this claim (its TRIAGED line), or null on seed claims. */
  engine_decision: { reason: string; at: string } | null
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
    res = await fetch(`${API_BASE}/api${path}`, { headers: { 'Content-Type': 'application/json' }, ...init })
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the ClaimDesk API.')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } }).error
    throw new ApiError(res.status, err?.code ?? 'UNKNOWN', err?.message ?? 'Request failed.')
  }
  return body as T
}

export interface QueueQuery {
  status?: string
  claim_type?: string
  flag?: string
  q?: string
  sort?: string
  order?: string
}

export const api = {
  queue: (query: QueueQuery) => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) if (value) params.set(key, value)
    const qs = params.toString()
    return request<{ claims: ClaimQueueItem[] }>(`/claims${qs ? `?${qs}` : ''}`)
  },
  summary: () =>
    request<{ needs_action: number; docs_pending: number; closed: number; approved: number; total: number }>('/claims/summary'),
  claim: (id: string) => request<ClaimDetail>(`/claims/${encodeURIComponent(id)}`),
  setStatus: (id: string, status: string, note?: string) =>
    request<ClaimDetail>(`/claims/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: JSON.stringify({ status, note }) }),
  addNote: (id: string, note: string) =>
    request<ClaimDetail>(`/claims/${encodeURIComponent(id)}/notes`, { method: 'POST', body: JSON.stringify({ note }) }),
  /** Ops verification of a customer-uploaded file. Confirming marks its document
   *  as received and re-runs triage; rejecting asks the customer to re-send. */
  verifyFile: (id: string, fileId: number, decision: 'CONFIRMED' | 'REJECTED') =>
    request<ClaimDetail>(`/claims/${encodeURIComponent(id)}/documents/files/${fileId}/verify`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    }),
  dispatchGarageReview: (id: string) =>
    request<{ review: GarageReview }>(`/claims/${encodeURIComponent(id)}/garage-review`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  /** Offers the garage's assessed estimate to the customer for a decision. */
  sendEstimateOffer: (id: string, assessmentId: number) =>
    request<ClaimDetail>(`/claims/${encodeURIComponent(id)}/estimate-offer`, {
      method: 'POST',
      body: JSON.stringify({ assessment_id: assessmentId }),
    }),
  resetDemoData: () => request<{ ok: boolean }>('/admin/reset', { method: 'POST' }),
  /** Runs the B5 SLA job (S1 reminders, S2 auto-close, S3 breach alerts) as of right now. */
  runSla: () =>
    request<{ actions: { claim_id: string; action: string }[] }>('/admin/run-sla', { method: 'POST', body: JSON.stringify({}) }),
}

/** Direct URL to an uploaded file's bytes — the <img src> for previews. */
export function fileUrl(claimId: string, fileId: number): string {
  return `${API_BASE}/api/claims/${encodeURIComponent(claimId)}/documents/files/${fileId}`
}
