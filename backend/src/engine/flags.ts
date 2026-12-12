/**
 * B2 risk flags — computed on every new claim, independently of which triage
 * rule fires (decision #18: all flags are facts about the claim; only
 * NCB_ADVISORY is "set by rule R6", so it is added by triage, not here).
 * Pure.
 */

import type { PayoutResult } from './payout.js'

export const HIGH_VALUE_INR = 100000

/** Days between two 'YYYY-MM-DD' dates (b - a), exact, no DST traps (UTC). */
export function daysBetween(dateA: string, dateB: string): number {
  return (parseIsoDate(dateB) - parseIsoDate(dateA)) / 86_400_000
}

function parseIsoDate(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

/** Causes that name a peril the policy actually covers (M-1). Anything else is read as an M-6 exclusion. */
const COVERED_CAUSES = new Set([
  'collision',
  'accident',
  'fire',
  'theft',
  'flood',
  'natural_calamity',
  'glass',
  'broken_glass',
  'stone',
  'storm',
  'hail',
  'cyclone',
  'earthquake',
])

function normalizeCause(cause: string): string {
  return cause.trim().toLowerCase().replace(/[\s-]+/g, '_')
}

export interface Declarations {
  driver_had_valid_licence: boolean
  alcohol_involved: boolean
  commercial_use: boolean
  cause: string
}

/** Why the claim hits an M-6 exclusion, or null. Unknown causes are treated as exclusionary (conservative reading). */
export function exclusionReason(declarations: Declarations): string | null {
  if (!declarations.driver_had_valid_licence) return 'driver had no valid licence'
  if (declarations.alcohol_involved) return 'alcohol or drugs involved'
  if (declarations.commercial_use) return 'private car used commercially'
  if (!COVERED_CAUSES.has(normalizeCause(declarations.cause))) {
    return `cause "${declarations.cause}" is not a covered peril (mechanical/electrical breakdown, wear and tear, or unknown)`
  }
  return null
}

export interface FlagContext {
  claimType: string
  incidentDate: string
  /** 'YYYY-MM-DDTHH:mm:ss', IST, no suffix. */
  reportedAt: string
  declarations: Declarations
  policy: {
    idvInr: number
    startDate: string
    endDate: string
    zeroDepAddon: boolean
  }
  payout: PayoutResult
  /** Other claims already on this policy (any status) — used for duplicate detection and the M-5 count. */
  priorClaimsOnPolicy: { claim_id: string; incident_date: string; status: string }[]
}

/** Claims that no longer count as live for DUPLICATE_SUSPECTED. WITHDRAWN joins the PDF's two because it is our terminal status (decision #7). */
export const DEAD_STATUSES = new Set(['REJECTED', 'AUTO_CLOSED', 'WITHDRAWN'])
/** Statuses that count as "approved" for M-5's 2-claim zero-dep limit. */
export const APPROVED_STATUSES = new Set(['FAST_TRACK_APPROVED', 'APPROVED', 'SETTLED'])

export function isPolicyActive(incidentDate: string, startDate: string, endDate: string): boolean {
  // ISO dates compare correctly as strings; both ends inclusive (M-7).
  return incidentDate >= startDate && incidentDate <= endDate
}

/** Approved claims on this policy whose incident_date falls inside the policy year (M-5). */
export function approvedClaimsThisYear(priorClaims: FlagContext['priorClaimsOnPolicy'], startDate: string, endDate: string): number {
  return priorClaims.filter(
    (c) => APPROVED_STATUSES.has(c.status) && c.incident_date >= startDate && c.incident_date <= endDate,
  ).length
}

/** All B2 flags except NCB_ADVISORY (triage adds that one when R6 fires). Returns a sorted set. */
export function computeFlags(ctx: FlagContext): string[] {
  const flags: string[] = []

  if (!isPolicyActive(ctx.incidentDate, ctx.policy.startDate, ctx.policy.endDate)) {
    flags.push('POLICY_INACTIVE')
  }
  if (exclusionReason(ctx.declarations) !== null) {
    flags.push('EXCLUSION')
  }
  // Calendar-date math, boundaries strict: < 15 days flags early, exactly 15 does not.
  if (daysBetween(ctx.policy.startDate, ctx.incidentDate) < 15) {
    flags.push('EARLY_CLAIM')
  }
  // reported_at *date* minus incident_date > 7 calendar days (time of day ignored).
  if (daysBetween(ctx.incidentDate, ctx.reportedAt.slice(0, 10)) > 7) {
    flags.push('LATE_INTIMATION')
  }
  if (hasLiveDuplicate(ctx.priorClaimsOnPolicy, ctx.incidentDate)) {
    flags.push('DUPLICATE_SUSPECTED')
  }
  if (ctx.payout.totalLossCandidate) {
    flags.push('TOTAL_LOSS_CANDIDATE')
  }
  if (ctx.payout.payableInr > HIGH_VALUE_INR) {
    flags.push('HIGH_VALUE')
  }
  if (ctx.policy.zeroDepAddon && approvedClaimsThisYear(ctx.priorClaimsOnPolicy, ctx.policy.startDate, ctx.policy.endDate) >= 2) {
    flags.push('ZERO_DEP_EXHAUSTED')
  }

  return flags.sort()
}

/** Live claims on the same policy with an incident date within 3 days of this one, either side (day 3 inclusive).
 *  These are the claims DUPLICATE_SUSPECTED points at — the desk's duplicate-resolution
 *  flow reuses this exact predicate (decision #55). */
export function liveDuplicates(
  priorClaims: FlagContext['priorClaimsOnPolicy'],
  incidentDate: string,
): { claim_id: string; incident_date: string; status: string }[] {
  return priorClaims.filter((c) => !DEAD_STATUSES.has(c.status) && Math.abs(daysBetween(c.incident_date, incidentDate)) <= 3)
}

/** True when any such claim exists — the B2 flag. */
function hasLiveDuplicate(priorClaims: FlagContext['priorClaimsOnPolicy'], incidentDate: string): boolean {
  return liveDuplicates(priorClaims, incidentDate).length > 0
}
