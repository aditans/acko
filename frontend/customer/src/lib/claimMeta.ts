/** Client-side mirrors of the ops playbook (B1) for display. The backend is authoritative. */

export const REQUIRED_DOCS: Record<string, string[]> = {
  accident: ['RC', 'DRIVING_LICENCE', 'REPAIR_ESTIMATE', 'PHOTOS'],
  theft: ['RC', 'DRIVING_LICENCE', 'FIR', 'BOTH_KEYS'],
  flood: ['RC', 'PHOTOS', 'REPAIR_ESTIMATE'],
  glass: ['RC', 'PHOTOS', 'REPAIR_ESTIMATE'],
}

export const DOC_LABELS: Record<string, string> = {
  RC: 'Registration certificate (RC)',
  DRIVING_LICENCE: 'Driving licence',
  REPAIR_ESTIMATE: 'Garage repair estimate',
  PHOTOS: 'Photos of the damage',
  FIR: 'FIR copy (police report)',
  BOTH_KEYS: 'Both car keys',
}

export const CLAIM_TYPE_META: Record<string, { label: string; hint: string }> = {
  accident: { label: 'Accident', hint: 'Collision, dents, broken parts' },
  theft: { label: 'Theft', hint: 'Vehicle stolen' },
  flood: { label: 'Flood', hint: 'Water damage, natural calamity' },
  glass: { label: 'Glass', hint: 'Windshield or window damage' },
}

export const PART_TYPES = ['plastic', 'rubber', 'fibreglass', 'glass', 'paint', 'labour', 'metal'] as const

export interface StatusInfo {
  label: string
  tone: 'good' | 'info' | 'warn' | 'bad' | 'neutral'
  /** What the customer should do / know right now. */
  headline: string
  body: string
  /** What happens next, so the page never dead-ends. */
  next: string
}

export const STATUS_INFO: Record<string, StatusInfo> = {
  MANUAL_REVIEW: {
    label: 'Under review',
    tone: 'info',
    headline: 'Your claim is being reviewed',
    body: 'A claims officer is going through your claim right now. You do not need to do anything.',
    next: 'You will see an update here as soon as there is a decision.',
  },
  SENIOR_REVIEW: {
    label: 'Senior review',
    tone: 'info',
    headline: 'A senior claim specialist is checking your claim',
    body: 'High-value or special cases get an extra pair of eyes. This is normal and usually resolves quickly.',
    next: 'We will update the status here once the senior review is done.',
  },
  DOCS_PENDING: {
    label: 'Documents needed',
    tone: 'warn',
    headline: 'We need a few documents from you',
    body: 'Your claim is on hold until we receive the missing documents listed below.',
    next: 'Share them with your claims officer — this page updates the moment they arrive.',
  },
  CUSTOMER_CONFIRMATION_PENDING: {
    label: 'Your decision needed',
    tone: 'warn',
    headline: 'Decide whether claiming is worth it for you',
    body: 'This claim pays less than the No-Claim Bonus you would lose at renewal. Our team will walk you through both options — continue the claim or withdraw it.',
    next: 'Nothing is approved or rejected until you decide.',
  },
  FAST_TRACK_APPROVED: {
    label: 'Approved',
    tone: 'good',
    headline: 'Good news — your claim is approved',
    body: 'Your claim cleared our automatic checks. The approved amount is shown below.',
    next: 'Repairs at a network garage are cashless — you pay nothing upfront beyond your deductible.',
  },
  APPROVED: {
    label: 'Approved',
    tone: 'good',
    headline: 'Your claim is approved',
    body: 'The approved amount is shown below.',
    next: 'Repairs at a network garage are cashless — you pay nothing upfront beyond your deductible.',
  },
  SETTLED: {
    label: 'Settled',
    tone: 'good',
    headline: 'Your claim is settled',
    body: 'The payment has been processed. This claim is complete.',
    next: 'No further action is needed.',
  },
  REJECT_RECOMMENDED: {
    label: 'In final review',
    tone: 'neutral',
    headline: 'Final checks are in progress',
    body: 'A senior member of our team is personally reviewing this claim before any decision is communicated to you.',
    next: 'We will contact you directly once the review is complete.',
  },
  REJECTED: {
    label: 'Rejected',
    tone: 'bad',
    headline: 'This claim cannot be paid',
    body: 'Our team reviewed your claim and confirmed it is not payable under your policy terms. You were notified with the reason.',
    next: 'If you believe this is a mistake, contact our support team with your claim number.',
  },
  AUTO_CLOSED: {
    label: 'Closed',
    tone: 'neutral',
    headline: 'This claim was closed automatically',
    body: 'We did not receive the required documents in time, so the claim was closed as per policy.',
    next: 'Our team can reopen it if you still have the documents — contact support with your claim number.',
  },
  WITHDRAWN: {
    label: 'Withdrawn',
    tone: 'neutral',
    headline: 'You chose not to continue this claim',
    body: 'The claim was withdrawn, so your No-Claim Bonus stays intact for the next renewal.',
    next: 'You can file a new claim any time if you change your mind.',
  },
}

export function statusInfo(status: string): StatusInfo {
  return STATUS_INFO[status] ?? { label: status, tone: 'neutral', headline: 'Claim update', body: '', next: '' }
}
