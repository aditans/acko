const API_BASE: string = import.meta.env.VITE_API_URL ?? ''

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

export interface Garage {
  garage_id: string
  name: string
  city: string
  network: boolean
}

export interface EstimateLine {
  item: string
  part_type: string
  amount_inr: number
}

export interface FileClaimPayload {
  claim_id?: string
  policy_no: string
  claim_type: string
  incident_date: string
  reported_at?: string
  garage_id: string
  description: string
  declarations: {
    driver_had_valid_licence: boolean
    alcohol_involved: boolean
    commercial_use: boolean
    cause: string
  }
  documents_submitted: string[]
  estimate: EstimateLine[]
}

export interface FileClaimResponse {
  claim_id: string
  status: string
  flags: string[]
  estimated_payable_inr: number
  missing_documents: string[]
  notifications: string[]
}

export interface AgentChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export type AgentEvent =
  | { type: 'tool_call'; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; name: string; result: unknown }
  | { type: 'text'; text: string }
  | { type: 'filed'; claim_id: string }
  | { type: 'error'; message: string }
  | { type: 'done' }

export interface ClaimQueueItem {
  claim_id: string
  policy_no: string
  claim_type: string
  incident_date: string
  status: string
  status_updated_at: string
  estimated_payable_inr: number | null
  approved_amount_inr: number | null
  holder_first_name: string
  reg_no: string
  make_model: string
  garage_name: string
  garage_network: boolean
  flags?: string[]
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

/** One uploaded document/image file. Bytes are fetched from `url`. */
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

/** An updated repair estimate (usually from the garage's assessment) offered to
 *  the customer, who chooses to go ahead or fall back to what they filed. */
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
  reported_at: string
  declarations: { driver_had_valid_licence: boolean; alcohol_involved: boolean; commercial_use: boolean; cause: string }
  reminders_sent: number
  ncb_decision: string | null
  policy: Policy | null
  garage: { garage_id: string; name: string; city: string; network: boolean }
  documents: string[]
  files: ClaimFile[]
  estimate_offer: EstimateOffer | null
  estimate: { id: number; item: string; part_type: string; amount_inr: number }[]
  flags: string[]
  events: ClaimEvent[]
  notifications: ClaimNotification[]
}

export class ApiError extends Error {
  code: string
  status: number
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export async function* streamAgentChat(messages: AgentChatMessage[], confirm = false): AsyncGenerator<AgentEvent> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}/api/agent/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, confirm }),
    })
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the assistant right now. Check your connection and try again.')
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: { code?: string; message?: string } }
    throw new ApiError(response.status, body.error?.code ?? 'UNKNOWN', body.error?.message ?? 'The assistant could not respond.')
  }
  if (!response.body) throw new ApiError(response.status, 'EMPTY_STREAM', 'The assistant returned no response.')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (line.trim()) yield JSON.parse(line) as AgentEvent
      }
      if (done) break
    }
    if (buffer.trim()) yield JSON.parse(buffer) as AgentEvent
  } finally {
    reader.releaseLock()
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

/** Multipart variant of request(): the browser must set the Content-Type
 *  (with the form boundary), so no header is sent here. */
async function requestForm<T>(path: string, form: FormData): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_BASE}/api${path}`, { method: 'POST', body: form })
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach ClaimDesk right now. Check your connection and try again.')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } }).error
    throw new ApiError(res.status, err?.code ?? 'UNKNOWN', err?.message ?? 'The upload failed. Please try again.')
  }
  return body as T
}

export interface UploadFilesResponse {
  files: ClaimFile[]
  claim: ClaimDetail
}

export const api = {
  lookupPolicy: (policyNo: string, regNo: string) =>
    request<Policy>(`/policies/lookup?policy_no=${encodeURIComponent(policyNo)}&reg_no=${encodeURIComponent(regNo)}`),
  listGarages: () => request<{ garages: Garage[] }>('/garages'),
  fileClaim: (payload: FileClaimPayload) =>
    request<FileClaimResponse>('/claims', { method: 'POST', body: JSON.stringify(payload) }),
  getClaim: (claimId: string) => request<ClaimDetail>(`/claims/${encodeURIComponent(claimId)}`),
  /** R6 follow-through: the customer's answer to a No-Claim Bonus advisory. */
  ncbDecision: (claimId: string, decision: 'CONTINUE' | 'DECLINED') =>
    request<ClaimDetail>(`/claims/${encodeURIComponent(claimId)}/ncb-decision`, { method: 'POST', body: JSON.stringify({ decision }) }),
  /** R3 follow-through: the customer confirms a missing document has been provided.
   *  The server records it and re-runs triage on the same facts. */
  submitDocuments: (claimId: string, documents: string[]) =>
    request<ClaimDetail>(`/claims/${encodeURIComponent(claimId)}/documents`, { method: 'POST', body: JSON.stringify({ documents }) }),
  /** Send the actual files (photos / PDFs) for one document type. Files land as
   *  PENDING — the ops team confirms them on their dashboard before the claim
   *  moves forward. The response carries the refreshed claim. */
  uploadClaimFiles: (claimId: string, docType: string, files: File[]) => {
    const form = new FormData()
    form.set('doc_type', docType)
    for (const file of files) form.append('files', file)
    return requestForm<UploadFilesResponse>(`/claims/${encodeURIComponent(claimId)}/documents/files`, form)
  },
  /** The customer's answer to an updated-estimate offer: go ahead (the claim's
   *  estimate and payable are replaced) or fall back (nothing changes). */
  decideEstimateOffer: (claimId: string, decision: 'ACCEPTED' | 'DECLINED') =>
    request<ClaimDetail>(`/claims/${encodeURIComponent(claimId)}/estimate-offer/decision`, { method: 'POST', body: JSON.stringify({ decision }) }),
}

/** Direct URL to an uploaded file's bytes — usable as an <img src> or a link. */
export function claimFileUrl(claimId: string, fileId: number): string {
  return `${API_BASE}/api/claims/${encodeURIComponent(claimId)}/documents/files/${fileId}`
}

/** Claims this customer filed on this device, newest first (no login in this build). */
export function recentClaims(): { claim_id: string; at: string }[] {
  try {
    return JSON.parse(localStorage.getItem('claimdesk:recent-claims') ?? '[]')
  } catch {
    return []
  }
}

export function rememberClaim(claimId: string): void {
  const list = recentClaims().filter((r) => r.claim_id !== claimId)
  list.unshift({ claim_id: claimId, at: new Date().toISOString() })
  localStorage.setItem('claimdesk:recent-claims', JSON.stringify(list.slice(0, 6)))
}
