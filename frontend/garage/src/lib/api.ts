const API_BASE: string = import.meta.env.VITE_API_URL ?? ''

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

export interface ClaimFile {
  id: number
  claim_id: string
  doc_type: string
  file_name: string
  mime_type: string
  size_bytes: number
  status: 'PENDING' | 'CONFIRMED' | 'REJECTED'
  uploaded_at: string
  uploaded_by: 'customer' | 'garage'
  url: string
}

export interface GarageAssessment {
  id: number
  outcome: 'ESTIMATE_PROVIDED' | 'NEEDS_MORE_INFO'
  photo_assessment: 'MATCHES_DAMAGE' | 'NEEDS_MORE_PHOTOS' | 'NO_PHOTOS'
  note: string
  submitted_at: string
  estimate: EstimateLine[]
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

export interface ReviewClaim {
  claim_id: string
  claim_type: string
  incident_date: string
  reported_at: string
  status: string
  description: string
  holder_first_name: string
  make_model: string
  reg_no: string
  garage: Garage
  estimate: (EstimateLine & { id: number })[]
  files: ClaimFile[]
}

export interface ReviewItem {
  review: GarageReview
  claim: ReviewClaim
}

export interface GarageAssessmentInput {
  garage_id: string
  outcome: GarageAssessment['outcome']
  photo_assessment: GarageAssessment['photo_assessment']
  note: string
  estimate: EstimateLine[]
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
  let response: Response
  try {
    response = await fetch(`${API_BASE}/api${path}`, {
      headers: { 'Content-Type': 'application/json' },
      ...init,
    })
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the ClaimDesk API.')
  }
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = (body as { error?: { code?: string; message?: string } }).error
    throw new ApiError(response.status, error?.code ?? 'UNKNOWN', error?.message ?? 'Request failed.')
  }
  return body as T
}

export const api = {
  garages: () => request<{ garages: Garage[] }>('/garages'),
  inbox: (garageId: string) => request<{ reviews: ReviewItem[] }>(`/garage/reviews?garage_id=${encodeURIComponent(garageId)}`),
  review: (reviewId: number, garageId: string) =>
    request<ReviewItem>(`/garage/reviews/${reviewId}?garage_id=${encodeURIComponent(garageId)}`),
  /** The workshop's own photos of the vehicle. Multipart, so the browser sets the
   *  Content-Type (with its boundary) — no JSON header here. */
  uploadPhotos: async (reviewId: number, garageId: string, files: File[]) => {
    const form = new FormData()
    form.set('garage_id', garageId)
    for (const file of files) form.append('files', file)
    let response: Response
    try {
      response = await fetch(`${API_BASE}/api/garage/reviews/${reviewId}/photos`, { method: 'POST', body: form })
    } catch {
      throw new ApiError(0, 'NETWORK', 'Cannot reach the ClaimDesk API.')
    }
    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
      const error = (body as { error?: { code?: string; message?: string } }).error
      throw new ApiError(response.status, error?.code ?? 'UNKNOWN', error?.message ?? 'Upload failed.')
    }
    return body as ReviewItem
  },
  submitAssessment: (reviewId: number, assessment: GarageAssessmentInput) =>
    request<{ review: GarageReview; claim: ReviewClaim }>(`/garage/reviews/${reviewId}/assessments`, {
      method: 'POST',
      body: JSON.stringify(assessment),
    }),
}

export function fileUrl(url: string): string {
  return `${API_BASE}${url}`
}