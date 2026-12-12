/**
 * B3 triage — R1..R8, first match wins. Returns the status plus a one-line,
 * human-explainable reason (the problem statement's example:
 * "R7: payout ₹6,750 ≤ ₹25,000, network garage → fast track"). Pure.
 */

import { exclusionReason, type Declarations } from './flags.js'
import type { PayoutResult } from './payout.js'
import { ncbAtStakeInr } from './payout.js'

export const FAST_TRACK_LIMIT_INR = 25000

export interface TriageContext {
  claimType: string
  incidentDate: string
  declarations: Declarations
  policy: { startDate: string; endDate: string; ncbPercent: number; baseOdPremiumInr: number }
  garageNetwork: boolean
  missingDocuments: string[]
  payout: PayoutResult
  /** Flags already computed for this claim (R5 reads them). */
  flags: string[]
  policyActive: boolean
  /** R6 re-run after the customer chose to continue: the advisory is acknowledged, so skip R6 (PO, decision #7). */
  skipR6?: boolean
}

export interface TriageResult {
  status: string
  ruleId: string
  reason: string
  /** NCB at stake, rounded (M-9) — used by R6, the advisory notification, and the UI. */
  ncbAtStakeInr: number
}

export function triageClaim(ctx: TriageContext): TriageResult {
  const ncbAtStake = ncbAtStakeInr(ctx.policy.ncbPercent, ctx.policy.baseOdPremiumInr)
  const payout = ctx.payout.payableInr
  const result = (status: string, ruleId: string, reason: string): TriageResult => ({
    status,
    ruleId,
    reason,
    ncbAtStakeInr: ncbAtStake,
  })

  // R1 — policy not active on the incident date (M-7, inclusive both ends).
  if (!ctx.policyActive) {
    return result(
      'REJECT_RECOMMENDED',
      'R1',
      `R1: policy not active on incident date ${ctx.incidentDate} (active ${ctx.policy.startDate} → ${ctx.policy.endDate}) — payout 0`,
    )
  }

  // R2 — any M-6 exclusion.
  const exclusion = exclusionReason(ctx.declarations)
  if (exclusion !== null) {
    return result('REJECT_RECOMMENDED', 'R2', `R2: exclusion — ${exclusion} — payout 0`)
  }

  // R3 — required documents missing (PO: on R1/R2 the checklist was never reached, so those return []).
  if (ctx.missingDocuments.length > 0) {
    return result('DOCS_PENDING', 'R3', `R3: missing documents — ${ctx.missingDocuments.join(', ')}`)
  }

  // R4 — theft, total-loss candidate, or high value.
  if (ctx.claimType === 'theft') {
    return result('SENIOR_REVIEW', 'R4', `R4: theft — payout is IDV minus deductible, senior review required`)
  }
  if (ctx.payout.totalLossCandidate) {
    return result(
      'SENIOR_REVIEW',
      'R4',
      `R4: total-loss candidate — gross ₹${ctx.payout.grossEstimateInr.toLocaleString('en-IN')} > 75% of IDV → senior review`,
    )
  }
  if (payout > 100000) {
    return result('SENIOR_REVIEW', 'R4', `R4: high value — payout ₹${payout.toLocaleString('en-IN')} > ₹1,00,000 → senior review`)
  }

  // R5 — early claim, late intimation, or suspected duplicate.
  if (ctx.flags.includes('EARLY_CLAIM')) {
    return result('MANUAL_REVIEW', 'R5', 'R5: incident within 15 days of policy start — manual review')
  }
  if (ctx.flags.includes('LATE_INTIMATION')) {
    return result('MANUAL_REVIEW', 'R5', 'R5: reported more than 7 days after the incident — manual review')
  }
  if (ctx.flags.includes('DUPLICATE_SUSPECTED')) {
    return result('MANUAL_REVIEW', 'R5', 'R5: another live claim on this policy within 3 days — manual review')
  }

  // R6 — the claim pays less than the NCB it would burn: the customer decides (M-9).
  if (!ctx.skipR6 && ncbAtStake > 0 && payout < ncbAtStake) {
    return result(
      'CUSTOMER_CONFIRMATION_PENDING',
      'R6',
      `R6: payout ₹${payout.toLocaleString('en-IN')} < NCB at stake ₹${ncbAtStake.toLocaleString('en-IN')} — customer decides whether claiming is worth it`,
    )
  }

  // R7 — small payout at a network garage.
  if (payout <= FAST_TRACK_LIMIT_INR && ctx.garageNetwork) {
    return result(
      'FAST_TRACK_APPROVED',
      'R7',
      `R7: payout ₹${payout.toLocaleString('en-IN')} ≤ ₹25,000, network garage → fast track`,
    )
  }

  // R8 — everything else.
  const why = payout > FAST_TRACK_LIMIT_INR ? `payout ₹${payout.toLocaleString('en-IN')} > ₹25,000` : 'non-network garage'
  return result('MANUAL_REVIEW', 'R8', `R8: ${why} → manual review`)
}
