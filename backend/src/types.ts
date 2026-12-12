/**
 * Shapes from the 2-student-kit data files (backend/seed/*.json).
 * Field names match the kit exactly — do not rename.
 */

export interface PolicyVehicle {
  make_model: string
  reg_no: string
  first_registration_date: string
}

export interface Policy {
  policy_no: string
  holder_first_name: string
  city: string
  vehicle: PolicyVehicle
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

export const CLAIM_TYPES = ['accident', 'theft', 'flood', 'glass'] as const
export type ClaimType = (typeof CLAIM_TYPES)[number]

export const PART_TYPES = ['plastic', 'rubber', 'fibreglass', 'glass', 'paint', 'labour', 'metal', 'total'] as const
export type PartType = (typeof PART_TYPES)[number]

export interface EstimateLine {
  item: string
  part_type: PartType
  amount_inr: number
}

export interface Declarations {
  driver_had_valid_licence: boolean
  alcohol_involved: boolean
  commercial_use: boolean
  cause: string
}

/** Statuses used across the playbook. WITHDRAWN is our extension for a declined NCB advisory (PO-confirmed). */
export const CLAIM_STATUSES = [
  'FAST_TRACK_APPROVED',
  'APPROVED',
  'SETTLED',
  'MANUAL_REVIEW',
  'SENIOR_REVIEW',
  'DOCS_PENDING',
  'CUSTOMER_CONFIRMATION_PENDING',
  'REJECT_RECOMMENDED',
  'REJECTED',
  'AUTO_CLOSED',
  'WITHDRAWN',
] as const
export type ClaimStatus = (typeof CLAIM_STATUSES)[number]

/** A claim as it appears in seed_claims.json (has status bookkeeping). */
export interface SeedClaim {
  claim_id: string
  policy_no: string
  claim_type: ClaimType
  incident_date: string
  reported_at: string
  garage_id: string
  description: string
  declarations: Declarations
  documents_submitted: string[]
  estimate: EstimateLine[]
  status: ClaimStatus
  status_updated_at: string
  reminders_sent: number
  last_reminder_at: string | null
  approved_amount_inr?: number
}

/** A claim as filed by a customer / the judges' script (no bookkeeping yet). */
export interface NewClaim {
  claim_id: string
  policy_no: string
  claim_type: ClaimType
  incident_date: string
  reported_at: string
  garage_id: string
  description: string
  declarations: Declarations
  documents_submitted: string[]
  estimate: EstimateLine[]
}

export interface PoliciesFile {
  today: string
  policies: Policy[]
}

export interface GaragesFile {
  garages: Garage[]
}

export interface SeedClaimsFile {
  claims: SeedClaim[]
}
