/**
 * The Level 2 engine, composed: payout (M-2..M-5) → flags (B2) → documents
 * (B1) → triage (B3) → notifications (B4). Pure TypeScript, zero LLM: every DB
 * read happens in the route/repo layer and gets passed in.
 */

import { missingDocuments } from './documents.js'
import { approvedClaimsThisYear, computeFlags, exclusionReason, isPolicyActive, type Declarations } from './flags.js'
import { filingNotifications, type OutboxNotification } from './notifications.js'
import { computePayout, ncbAtStakeInr, type PayoutResult } from './payout.js'
import { triageClaim } from './triage.js'

export interface EngineClaim {
  claim_type: string
  incident_date: string
  reported_at: string
  declarations: Declarations
  documents_submitted: string[]
  estimate: { item: string; part_type: string; amount_inr: number }[]
}

export interface EnginePolicy {
  policy_no: string
  first_registration_date: string
  idv_inr: number
  start_date: string
  end_date: string
  zero_dep_addon: boolean
  ncb_percent: number
  base_od_premium_inr: number
}

/** Other claims already on this policy, newest data first is fine — the engine only filters. */
export interface EnginePriorClaim {
  claim_id: string
  incident_date: string
  status: string
}

export interface EvaluateContext {
  claim: EngineClaim
  policy: EnginePolicy
  garage: { network: boolean }
  /** Every other claim on the same policy — feeds DUPLICATE_SUSPECTED and the M-5 zero-dep count. */
  priorClaimsOnPolicy: EnginePriorClaim[]
  /** True when re-triaging after the customer acknowledged an NCB advisory (R6 skipped). */
  skipR6?: boolean
}

export interface EngineDecision {
  status: string
  ruleId: string
  /** One explainable line, e.g. "R7: payout ₹6,750 ≤ ₹25,000, network garage → fast track". */
  reason: string
  flags: string[]
  missingDocuments: string[]
  estimatedPayableInr: number
  ncbAtStakeInr: number
  /** Outbox rows beyond the ACK every filing gets, in order fired. */
  notifications: OutboxNotification[]
  payout: PayoutResult
}

export function evaluateNewClaim(ctx: EvaluateContext): EngineDecision {
  const { claim, policy, garage } = ctx

  const policyActive = isPolicyActive(claim.incident_date, policy.start_date, policy.end_date)
  const approvedThisYear = approvedClaimsThisYear(ctx.priorClaimsOnPolicy, policy.start_date, policy.end_date)

  // The payout estimate is the claim's size before triage overrides it; flags read this
  // figure so an excluded high-value claim still shows HIGH_VALUE next to EXCLUSION.
  const payout = computePayout({
    claimType: claim.claim_type,
    incidentDate: claim.incident_date,
    firstRegistrationDate: policy.first_registration_date,
    idvInr: policy.idv_inr,
    estimate: claim.estimate,
    zeroDepAddon: policy.zero_dep_addon,
    approvedClaimsThisYear: approvedThisYear,
  })

  const flags = computeFlags({
    claimType: claim.claim_type,
    incidentDate: claim.incident_date,
    reportedAt: claim.reported_at,
    declarations: claim.declarations,
    policy: {
      idvInr: policy.idv_inr,
      startDate: policy.start_date,
      endDate: policy.end_date,
      zeroDepAddon: policy.zero_dep_addon,
    },
    payout,
    priorClaimsOnPolicy: ctx.priorClaimsOnPolicy,
  })

  const missing = missingDocuments(claim.claim_type, claim.documents_submitted)

  const triage = triageClaim({
    claimType: claim.claim_type,
    incidentDate: claim.incident_date,
    declarations: claim.declarations,
    policy: {
      startDate: policy.start_date,
      endDate: policy.end_date,
      ncbPercent: policy.ncb_percent,
      baseOdPremiumInr: policy.base_od_premium_inr,
    },
    garageNetwork: garage.network,
    missingDocuments: missing,
    payout,
    flags,
    policyActive,
    skipR6: ctx.skipR6,
  })

  // NCB_ADVISORY is the only flag "set by rule R6" (B2) — it appears only when R6 fires.
  const finalFlags = triage.ruleId === 'R6' ? [...flags, 'NCB_ADVISORY'].sort() : flags

  // R1/R2 pay nothing (B3); every other status exposes the payout estimate.
  const estimatedPayableInr = triage.ruleId === 'R1' || triage.ruleId === 'R2' ? 0 : payout.payableInr
  const responseMissingDocuments = triage.ruleId === 'R1' || triage.ruleId === 'R2' ? [] : missing

  const notifications = filingNotifications(triage.status, {
    missingDocuments: responseMissingDocuments,
    estimatedPayableInr,
    ncbAtStakeInr: triage.ncbAtStakeInr,
  })

  return {
    status: triage.status,
    ruleId: triage.ruleId,
    reason: triage.reason,
    flags: finalFlags,
    missingDocuments: responseMissingDocuments,
    estimatedPayableInr,
    ncbAtStakeInr: triage.ncbAtStakeInr,
    notifications,
    payout,
  }
}

// Re-exported for callers (routes/tests) that need the pieces directly.
export { exclusionReason, isPolicyActive, ncbAtStakeInr }
export { missingDocuments }
export { computePayout }
