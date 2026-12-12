/**
 * Part A payout math: per-line depreciation (M-4), the zero-dep add-on and its
 * 2-claim limit (M-5), the compulsory deductible (M-3), the IDV clamp, and the
 * theft / total-loss branch (M-2, decision #15). Pure.
 */

import { amountAfterDepreciation, carAgeMonths, lineRatePercent } from './depreciation.js'

export const DEDUCTIBLE_INR = 1000
export const TOTAL_LOSS_RATIO = 0.75

export interface PayoutInput {
  claimType: string
  incidentDate: string
  firstRegistrationDate: string
  idvInr: number
  estimate: { item: string; part_type: string; amount_inr: number }[]
  zeroDepAddon: boolean
  /** Approved claims already on this policy for the policy year of this incident (M-5 count). */
  approvedClaimsThisYear: number
}

export interface PayoutResult {
  /** Sum of estimate lines before any depreciation. */
  grossEstimateInr: number
  /** The estimated payable amount, rounded once. */
  payableInr: number
  /** True when the zero-dep add-on skipped all depreciation (M-5). */
  zeroDepApplied: boolean
  /** True when not theft and gross > 75% of IDV (B2). */
  totalLossCandidate: boolean
}

export function computePayout(input: PayoutInput): PayoutResult {
  const gross = input.estimate.reduce((sum, line) => sum + line.amount_inr, 0)
  const isTheft = input.claimType === 'theft'
  const totalLoss = !isTheft && gross > TOTAL_LOSS_RATIO * input.idvInr

  if (isTheft || totalLoss) {
    // M-2: "For theft or total loss, the payout is the IDV minus the deductible."
    // Estimate lines are ignored for theft; for a total-loss candidate this branch
    // replaces the repair math (decision #15). Isolated here so it can be flipped.
    return {
      grossEstimateInr: gross,
      payableInr: Math.max(0, input.idvInr - DEDUCTIBLE_INR),
      zeroDepApplied: false,
      totalLossCandidate: totalLoss,
    }
  }

  const age = carAgeMonths(input.firstRegistrationDate, input.incidentDate)
  // M-5: zero-dep waives depreciation only for the first 2 approved claims of the policy year.
  const zeroDepApplied = input.zeroDepAddon && input.approvedClaimsThisYear < 2

  const afterDepreciation = input.estimate.reduce((sum, line) => {
    const payable = zeroDepApplied
      ? line.amount_inr
      : amountAfterDepreciation(line.amount_inr, lineRatePercent(line.part_type, age))
    return sum + payable
  }, 0)

  return {
    grossEstimateInr: gross,
    payableInr: clampAndRound(afterDepreciation - DEDUCTIBLE_INR, 0, input.idvInr),
    zeroDepApplied,
    totalLossCandidate: false,
  }
}

/** NCB at stake (M-9): ncb_percent x base premium, rounded to the nearest rupee. */
export function ncbAtStakeInr(ncbPercent: number, baseOdPremiumInr: number): number {
  return Math.round((ncbPercent / 100) * baseOdPremiumInr)
}

function clampAndRound(value: number, min: number, max: number): number {
  return Math.min(Math.max(Math.round(value), min), max)
}
