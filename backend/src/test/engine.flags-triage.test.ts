import { describe, expect, it } from 'vitest'
import { computeFlags, daysBetween, exclusionReason, isPolicyActive } from '../engine/flags.js'
import { triageClaim } from '../engine/triage.js'
import { filingNotifications } from '../engine/notifications.js'
import { computePayout, type PayoutResult } from '../engine/payout.js'

const cleanDeclarations = { driver_had_valid_licence: true, alcohol_involved: false, commercial_use: false, cause: 'collision' }

const baseClaim = {
  claimType: 'accident',
  incidentDate: '2026-12-01',
  reportedAt: '2026-12-01T20:00:00',
  declarations: cleanDeclarations,
  estimate: [{ item: 'Bumper', part_type: 'plastic', amount_inr: 5000 }],
}

const basePolicy = {
  idvInr: 380000,
  startDate: '2026-07-01',
  endDate: '2027-06-30',
  zeroDepAddon: false,
}

const baseTriage = {
  claimType: 'accident',
  incidentDate: '2026-12-01',
  declarations: cleanDeclarations,
  policy: { startDate: '2026-07-01', endDate: '2027-06-30', ncbPercent: 0, baseOdPremiumInr: 8000 },
  garageNetwork: true,
  missingDocuments: [],
  payout: computePayout({
    claimType: 'accident',
    incidentDate: '2026-12-01',
    firstRegistrationDate: '2019-07-01',
    idvInr: 380000,
    estimate: baseClaim.estimate,
    zeroDepAddon: false,
    approvedClaimsThisYear: 0,
  }),
  flags: [] as string[],
  policyActive: true,
}

/** Builder for a FlagContext: merges partial claim/policy overrides onto the clean baseline. */
function flagsWith(overrides: {
  claim?: Partial<typeof baseClaim>
  policy?: Partial<typeof basePolicy>
  payout?: PayoutResult
  priorClaimsOnPolicy?: { claim_id: string; incident_date: string; status: string }[]
}) {
  const { claim, policy, payout, priorClaimsOnPolicy } = overrides
  return computeFlags({
    claimType: claim?.claimType ?? baseClaim.claimType,
    incidentDate: claim?.incidentDate ?? baseClaim.incidentDate,
    reportedAt: claim?.reportedAt ?? baseClaim.reportedAt,
    declarations: claim?.declarations ?? baseClaim.declarations,
    policy: { ...basePolicy, ...policy },
    payout: payout ?? baseTriage.payout,
    priorClaimsOnPolicy: priorClaimsOnPolicy ?? [],
  })
}

describe('B2 flags — strict boundaries (decision #8)', () => {
  it('EARLY_CLAIM: < 15 days after policy start; exactly 15 elapsed days is not flagged', () => {
    expect(flagsWith({ claim: { ...baseClaim, incidentDate: '2026-07-14' } })).toContain('EARLY_CLAIM') // 13 days
    expect(flagsWith({ claim: { ...baseClaim, incidentDate: '2026-07-15' } })).toContain('EARLY_CLAIM') // 14 days
    expect(flagsWith({ claim: { ...baseClaim, incidentDate: '2026-07-16' } })).not.toContain('EARLY_CLAIM') // exactly 15
  })

  it('LATE_INTIMATION: reported date > 7 days after incident; exactly 7 is not flagged (time of day ignored)', () => {
    expect(flagsWith({ claim: { ...baseClaim, incidentDate: '2026-12-01', reportedAt: '2026-12-08T23:59:00' } })).not.toContain('LATE_INTIMATION')
    expect(flagsWith({ claim: { ...baseClaim, incidentDate: '2026-12-01', reportedAt: '2026-12-09T00:01:00' } })).toContain('LATE_INTIMATION')
  })

  it('DUPLICATE_SUSPECTED: within 3 days either side, day 3 inclusive; dead claims excluded', () => {
    const priors = (status: string, incident: string) => [{ claim_id: 'CL-9999', incident_date: incident, status }]
    expect(flagsWith({ claim: baseClaim, priorClaimsOnPolicy: priors('MANUAL_REVIEW', '2026-12-04') })).toContain('DUPLICATE_SUSPECTED')
    expect(flagsWith({ claim: baseClaim, priorClaimsOnPolicy: priors('MANUAL_REVIEW', '2026-11-28') })).toContain('DUPLICATE_SUSPECTED')
    expect(flagsWith({ claim: baseClaim, priorClaimsOnPolicy: priors('MANUAL_REVIEW', '2026-12-05') })).not.toContain('DUPLICATE_SUSPECTED')
    expect(flagsWith({ claim: baseClaim, priorClaimsOnPolicy: priors('REJECTED', '2026-12-01') })).not.toContain('DUPLICATE_SUSPECTED')
    expect(flagsWith({ claim: baseClaim, priorClaimsOnPolicy: priors('AUTO_CLOSED', '2026-12-01') })).not.toContain('DUPLICATE_SUSPECTED')
    expect(flagsWith({ claim: baseClaim, priorClaimsOnPolicy: priors('WITHDRAWN', '2026-12-01') })).not.toContain('DUPLICATE_SUSPECTED')
  })

  it('ZERO_DEP_EXHAUSTED: zero-dep policy with 2 approved claims this policy year', () => {
    const yearPriors = [
      { claim_id: 'CL-A', incident_date: '2026-09-01', status: 'SETTLED' },
      { claim_id: 'CL-B', incident_date: '2026-10-01', status: 'FAST_TRACK_APPROVED' },
    ]
    const outsideYear = [
      { claim_id: 'CL-C', incident_date: '2026-09-01', status: 'SETTLED' },
      { claim_id: 'CL-D', incident_date: '2025-06-01', status: 'SETTLED' },
    ]
    expect(flagsWith({ claim: baseClaim, policy: { ...basePolicy, zeroDepAddon: true }, priorClaimsOnPolicy: yearPriors })).toContain('ZERO_DEP_EXHAUSTED')
    expect(flagsWith({ claim: baseClaim, policy: { ...basePolicy, zeroDepAddon: true }, priorClaimsOnPolicy: outsideYear })).not.toContain('ZERO_DEP_EXHAUSTED')
    expect(flagsWith({ claim: baseClaim, policy: { ...basePolicy, zeroDepAddon: false }, priorClaimsOnPolicy: yearPriors })).not.toContain('ZERO_DEP_EXHAUSTED')
  })

  it('POLICY_INACTIVE uses inclusive ends (M-7)', () => {
    expect(isPolicyActive('2026-07-01', '2026-07-01', '2027-06-30')).toBe(true)
    expect(isPolicyActive('2027-06-30', '2026-07-01', '2027-06-30')).toBe(true)
    expect(isPolicyActive('2027-07-01', '2026-07-01', '2027-06-30')).toBe(false)
  })

  it('HIGH_VALUE reads the estimated payout above exactly ₹1,00,000', () => {
    const payout = computePayout({
      claimType: 'accident',
      incidentDate: '2026-12-01',
      firstRegistrationDate: '2026-11-01',
      idvInr: 380000,
      estimate: [{ item: 'Big', part_type: 'glass', amount_inr: 101000 }],
      zeroDepAddon: false,
      approvedClaimsThisYear: 0,
    })
    expect(payout.payableInr).toBe(100000)
    const atBoundary = flagsWith({ payout })
    expect(atBoundary).not.toContain('HIGH_VALUE')

    const over = { ...payout, payableInr: 100001 }
    expect(flagsWith({ payout: over })).toContain('HIGH_VALUE')
  })
})

describe('M-6 exclusions', () => {
  it('fires on licence, alcohol, commercial use, and uncovered causes', () => {
    expect(exclusionReason({ ...cleanDeclarations, driver_had_valid_licence: false })).toMatch(/licence/)
    expect(exclusionReason({ ...cleanDeclarations, alcohol_involved: true })).toMatch(/alcohol/)
    expect(exclusionReason({ ...cleanDeclarations, commercial_use: true })).toMatch(/commercially/)
    expect(exclusionReason({ ...cleanDeclarations, cause: 'mechanical_breakdown' })).toMatch(/not a covered peril/)
    expect(exclusionReason({ ...cleanDeclarations, cause: 'wear_and_tear' })).toMatch(/not a covered peril/)
  })

  it('accepts M-1 perils in any casing, treats unknown causes as exclusionary (conservative)', () => {
    expect(exclusionReason({ ...cleanDeclarations, cause: 'Collision' })).toBeNull()
    expect(exclusionReason({ ...cleanDeclarations, cause: 'fire' })).toBeNull()
    expect(exclusionReason({ ...cleanDeclarations, cause: 'natural calamity' })).toBeNull()
    expect(exclusionReason({ ...cleanDeclarations, cause: 'something weird' })).not.toBeNull()
  })
})

describe('B3 triage — first match wins', () => {
  it('R1 beats everything, including missing documents, and returns payout 0', () => {
    const result = triageClaim({ ...baseTriage, policyActive: false, missingDocuments: ['FIR'] })
    expect(result.status).toBe('REJECT_RECOMMENDED')
    expect(result.ruleId).toBe('R1')
  })

  it('R2 beats R3 (exclusion with missing docs still rejects)', () => {
    const result = triageClaim({ ...baseTriage, declarations: { ...cleanDeclarations, alcohol_involved: true }, missingDocuments: ['FIR'] })
    expect(result.status).toBe('REJECT_RECOMMENDED')
    expect(result.ruleId).toBe('R2')
  })

  it('R3 beats R4 (missing docs before senior review)', () => {
    const highValuePayout = computePayout({
      claimType: 'accident',
      incidentDate: '2026-12-01',
      firstRegistrationDate: '2026-11-01',
      idvInr: 500000,
      estimate: [{ item: 'Big', part_type: 'glass', amount_inr: 300000 }],
      zeroDepAddon: false,
      approvedClaimsThisYear: 0,
    })
    const result = triageClaim({ ...baseTriage, payout: highValuePayout, missingDocuments: ['FIR'] })
    expect(result.status).toBe('DOCS_PENDING')
    expect(result.ruleId).toBe('R3')
  })

  it('R4 senior review for theft / total loss / high value', () => {
    const theft = triageClaim({ ...baseTriage, claimType: 'theft' })
    expect(theft.status).toBe('SENIOR_REVIEW')
    expect(theft.ruleId).toBe('R4')

    const highPayout = { ...baseTriage.payout, payableInr: 150000 }
    expect(triageClaim({ ...baseTriage, payout: highPayout }).status).toBe('SENIOR_REVIEW')

    const totalLoss = { ...baseTriage.payout, totalLossCandidate: true, grossEstimateInr: 300000 }
    expect(triageClaim({ ...baseTriage, payout: totalLoss }).status).toBe('SENIOR_REVIEW')
  })

  it('R5 manual review for early/late/duplicate flags, and R5 beats R6', () => {
    const late = triageClaim({ ...baseTriage, flags: ['LATE_INTIMATION'], policy: { ...baseTriage.policy, ncbPercent: 50, baseOdPremiumInr: 8000 } })
    expect(late.status).toBe('MANUAL_REVIEW')
    expect(late.ruleId).toBe('R5')
  })

  it('R6 fires when NCB at stake > 0 and payout < stake; equal stake falls through to R7', () => {
    const atStake = { ...baseTriage.policy, ncbPercent: 50, baseOdPremiumInr: 8000 } // ₹4,000
    const smallPayout = { ...baseTriage.payout, payableInr: 3999 }
    const r6 = triageClaim({ ...baseTriage, policy: atStake, payout: smallPayout })
    expect(r6.status).toBe('CUSTOMER_CONFIRMATION_PENDING')
    expect(r6.ruleId).toBe('R6')

    const equalPayout = { ...baseTriage.payout, payableInr: 4000 }
    const r7 = triageClaim({ ...baseTriage, policy: atStake, payout: equalPayout })
    expect(r7.status).toBe('FAST_TRACK_APPROVED')
    expect(r7.ruleId).toBe('R7')
  })

  it('skipR6 acknowledges the advisory (the R6 continue path)', () => {
    const atStake = { ...baseTriage.policy, ncbPercent: 50, baseOdPremiumInr: 8000 }
    const smallPayout = { ...baseTriage.payout, payableInr: 3999 }
    const result = triageClaim({ ...baseTriage, policy: atStake, payout: smallPayout, skipR6: true })
    expect(result.status).toBe('FAST_TRACK_APPROVED')
    expect(result.ruleId).toBe('R7')
  })

  it('R7 fast-tracks only when payout ≤ ₹25,000 AND network garage', () => {
    expect(triageClaim({ ...baseTriage, payout: { ...baseTriage.payout, payableInr: 25000 } }).status).toBe('FAST_TRACK_APPROVED')
    expect(triageClaim({ ...baseTriage, garageNetwork: false }).status).toBe('MANUAL_REVIEW')
    expect(triageClaim({ ...baseTriage, payout: { ...baseTriage.payout, payableInr: 25001 } }).status).toBe('MANUAL_REVIEW')
  })

  it('reasons are one line and lead with the rule id', () => {
    const reason = triageClaim({ ...baseTriage, payout: { ...baseTriage.payout, payableInr: 6750 } }).reason
    expect(reason).toBe('R7: payout ₹6,750 ≤ ₹25,000, network garage → fast track')
  })
})

describe('B4 filing notifications', () => {
  it('maps statuses to outbox templates; REJECT_RECOMMENDED sends nothing automatically', () => {
    expect(filingNotifications('DOCS_PENDING', { missingDocuments: ['FIR'], estimatedPayableInr: 0, ncbAtStakeInr: 0 })[0].template).toBe('DOCS_MISSING')
    expect(filingNotifications('FAST_TRACK_APPROVED', { missingDocuments: [], estimatedPayableInr: 6750, ncbAtStakeInr: 0 })[0].template).toBe('APPROVED')
    expect(filingNotifications('CUSTOMER_CONFIRMATION_PENDING', { missingDocuments: [], estimatedPayableInr: 3300, ncbAtStakeInr: 3825 })[0].template).toBe('NCB_ADVISORY')
    expect(filingNotifications('REJECT_RECOMMENDED', { missingDocuments: [], estimatedPayableInr: 0, ncbAtStakeInr: 0 })).toEqual([])
    expect(filingNotifications('MANUAL_REVIEW', { missingDocuments: [], estimatedPayableInr: 9000, ncbAtStakeInr: 0 })).toEqual([])
  })
})

describe('date helpers', () => {
  it('daysBetween is exact and signed', () => {
    expect(daysBetween('2026-12-01', '2026-12-08')).toBe(7)
    expect(daysBetween('2026-12-08', '2026-12-01')).toBe(-7)
    expect(daysBetween('2026-11-30', '2026-12-01')).toBe(1)
  })
})
