/** Ops-side display metadata. The backend is authoritative; this only drives copy and colors. */

export const REQUIRED_DOCS: Record<string, string[]> = {
  accident: ['RC', 'DRIVING_LICENCE', 'REPAIR_ESTIMATE', 'PHOTOS'],
  theft: ['RC', 'DRIVING_LICENCE', 'FIR', 'BOTH_KEYS'],
  flood: ['RC', 'PHOTOS', 'REPAIR_ESTIMATE'],
  glass: ['RC', 'PHOTOS', 'REPAIR_ESTIMATE'],
}

export const DOC_LABELS: Record<string, string> = {
  RC: 'RC',
  DRIVING_LICENCE: 'Driving licence',
  REPAIR_ESTIMATE: 'Repair estimate',
  PHOTOS: 'Photos',
  FIR: 'FIR',
  BOTH_KEYS: 'Both keys',
}

export const FLAG_META: Record<string, { label: string; explanation: string; tone: 'red' | 'amber' | 'slate' }> = {
  POLICY_INACTIVE: { label: 'Policy inactive', explanation: 'Incident date falls outside the policy period.', tone: 'red' },
  EXCLUSION: { label: 'Exclusion', explanation: 'A policy exclusion applies (licence, alcohol, commercial use, or breakdown).', tone: 'red' },
  EARLY_CLAIM: { label: 'Early claim', explanation: 'Incident less than 15 days after policy start — verify details.', tone: 'amber' },
  LATE_INTIMATION: { label: 'Late intimation', explanation: 'Reported more than 7 days after the incident.', tone: 'amber' },
  DUPLICATE_SUSPECTED: { label: 'Duplicate?', explanation: 'Another active claim on this policy has an incident date within 3 days.', tone: 'amber' },
  TOTAL_LOSS_CANDIDATE: { label: 'Total loss?', explanation: 'Gross estimate exceeds 75% of IDV.', tone: 'amber' },
  HIGH_VALUE: { label: 'High value', explanation: 'Estimated payout above ₹1,00,000.', tone: 'amber' },
  ZERO_DEP_EXHAUSTED: { label: 'Zero-dep used', explanation: 'Two zero-dep claims already approved this policy year.', tone: 'amber' },
  NCB_ADVISORY: { label: 'NCB advisory', explanation: 'Payout is less than the No-Claim Bonus at stake — customer decides.', tone: 'slate' },
}

export const STATUS_LABELS: Record<string, string> = {
  FAST_TRACK_APPROVED: 'Fast-track approved',
  APPROVED: 'Approved',
  SETTLED: 'Settled',
  MANUAL_REVIEW: 'Manual review',
  SENIOR_REVIEW: 'Senior review',
  DOCS_PENDING: 'Docs pending',
  CUSTOMER_CONFIRMATION_PENDING: 'Customer confirmation',
  REJECT_RECOMMENDED: 'Reject recommended',
  REJECTED: 'Rejected',
  AUTO_CLOSED: 'Auto closed',
  WITHDRAWN: 'Withdrawn',
}

export const STATUS_TONES: Record<string, 'good' | 'info' | 'warn' | 'bad' | 'neutral'> = {
  FAST_TRACK_APPROVED: 'good',
  APPROVED: 'good',
  SETTLED: 'good',
  MANUAL_REVIEW: 'info',
  SENIOR_REVIEW: 'info',
  DOCS_PENDING: 'warn',
  CUSTOMER_CONFIRMATION_PENDING: 'warn',
  REJECT_RECOMMENDED: 'bad',
  REJECTED: 'bad',
  AUTO_CLOSED: 'neutral',
  WITHDRAWN: 'neutral',
}

/** The status picker groups: which statuses ops may set, in the order an ops person thinks. */
export const SETTABLE_STATUSES = [
  'MANUAL_REVIEW',
  'SENIOR_REVIEW',
  'DOCS_PENDING',
  'CUSTOMER_CONFIRMATION_PENDING',
  'FAST_TRACK_APPROVED',
  'APPROVED',
  'SETTLED',
  'REJECT_RECOMMENDED',
  'REJECTED',
  'AUTO_CLOSED',
] as const

export const CLAIM_TYPES = ['accident', 'theft', 'flood', 'glass']

/** S3 breach line: reviews pending more than 48 hours. Amber from 24h. */
export function ageTone(hoursInStatus: number, status: string): 'ok' | 'warn' | 'breach' {
  if (status === 'MANUAL_REVIEW' || status === 'SENIOR_REVIEW') {
    if (hoursInStatus > 48) return 'breach'
    if (hoursInStatus > 24) return 'warn'
  }
  return 'ok'
}
