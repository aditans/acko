import { describe, expect, it } from 'vitest'
import { amountAfterDepreciation, carAgeMonths, lineRatePercent, metalRatePercent } from '../engine/depreciation.js'
import { computePayout, ncbAtStakeInr } from '../engine/payout.js'

describe('M-4 car age in full months', () => {
  it('counts a month only once its day-of-month is reached (the plan example)', () => {
    expect(carAgeMonths('2024-08-10', '2026-08-09')).toBe(23)
    expect(carAgeMonths('2024-08-10', '2026-08-10')).toBe(24)
  })

  it('handles month-end registrations and wrap-around', () => {
    expect(carAgeMonths('2025-10-01', '2026-12-03')).toBe(14) // PC-2's car
    expect(carAgeMonths('2023-01-05', '2026-11-20')).toBe(46) // PC-4's car
    expect(carAgeMonths('2019-07-01', '2026-12-01')).toBe(89) // PC-1's car
    expect(carAgeMonths('2020-04-22', '2026-12-04')).toBe(79) // CL-0110's car
  })

  it('never goes negative', () => {
    expect(carAgeMonths('2026-12-01', '2026-12-01')).toBe(0)
    expect(carAgeMonths('2026-12-10', '2026-12-01')).toBe(0)
  })
})

describe('M-4 metal depreciation buckets (full months)', () => {
  const cases: [number, number][] = [
    [0, 0], [6, 0],
    [7, 5], [12, 5],
    [13, 10], [24, 10],
    [25, 15], [36, 15],
    [37, 25], [48, 25],
    [49, 35], [60, 35],
    [61, 40], [89, 40],
  ]
  it.each(cases)('%i months -> %i%%', (months, expected) => {
    expect(metalRatePercent(months)).toBe(expected)
  })

  it('fixed rates: plastic/rubber 50, fibreglass 30, glass 0, paint 25, labour 0', () => {
    expect(lineRatePercent('plastic', 10)).toBe(50)
    expect(lineRatePercent('rubber', 10)).toBe(50)
    expect(lineRatePercent('fibreglass', 10)).toBe(30)
    expect(lineRatePercent('glass', 10)).toBe(0)
    expect(lineRatePercent('paint', 10)).toBe(25)
    expect(lineRatePercent('labour', 10)).toBe(0)
  })

  it('line math keeps fractions until the final round', () => {
    expect(amountAfterDepreciation(9000, 10)).toBe(8100)
    expect(amountAfterDepreciation(1000, 25)).toBe(750)
  })
})

const baseInput = {
  claimType: 'accident',
  incidentDate: '2026-12-01',
  firstRegistrationDate: '2019-07-01',
  idvInr: 380000,
  zeroDepAddon: false,
  approvedClaimsThisYear: 0,
}

describe('payout (M-2..M-5)', () => {
  it('PC-1 vector: plastic 50% + paint 25% + labour 0% − deductible = 6,750', () => {
    const result = computePayout({
      ...baseInput,
      estimate: [
        { item: 'Rear bumper', part_type: 'plastic', amount_inr: 7000 },
        { item: 'Paint', part_type: 'paint', amount_inr: 3000 },
        { item: 'Labour', part_type: 'labour', amount_inr: 2000 },
      ],
    })
    expect(result.payableInr).toBe(6750)
    expect(result.zeroDepApplied).toBe(false)
    expect(result.totalLossCandidate).toBe(false)
  })

  it('PC-3 vector: zero-dep skips all depreciation -> 10,000 − 1,000 = 9,000', () => {
    const result = computePayout({
      ...baseInput,
      incidentDate: '2026-11-01',
      firstRegistrationDate: '2026-05-20',
      idvInr: 1150000,
      zeroDepAddon: true,
      estimate: [
        { item: 'Front bumper', part_type: 'plastic', amount_inr: 8000 },
        { item: 'Labour', part_type: 'labour', amount_inr: 2000 },
      ],
    })
    expect(result.payableInr).toBe(9000)
    expect(result.zeroDepApplied).toBe(true)
  })

  it('M-5 limit: a zero-dep policy with 2 approved claims this year depreciates normally', () => {
    const result = computePayout({
      ...baseInput,
      zeroDepAddon: true,
      approvedClaimsThisYear: 2,
      estimate: [{ item: 'Bumper', part_type: 'plastic', amount_inr: 10000 }],
    })
    expect(result.zeroDepApplied).toBe(false)
    expect(result.payableInr).toBe(4000) // 5000 + 0 labour - 1000
  })

  it('PC-5 vector: theft pays IDV − deductible, estimate lines ignored', () => {
    const result = computePayout({
      ...baseInput,
      claimType: 'theft',
      idvInr: 400000,
      estimate: [{ item: 'Vehicle (theft)', part_type: 'total', amount_inr: 400000 }],
    })
    expect(result.payableInr).toBe(399000)
  })

  it('M-2 total-loss branch (decision #15): gross > 75% of IDV pays IDV − 1,000, not repair math', () => {
    const result = computePayout({
      ...baseInput,
      idvInr: 100000,
      estimate: [{ item: 'Everything', part_type: 'labour', amount_inr: 76000 }],
    })
    expect(result.totalLossCandidate).toBe(true)
    expect(result.payableInr).toBe(99000)
  })

  it('exactly 75% of IDV is NOT a total-loss candidate (strict boundary)', () => {
    const result = computePayout({
      ...baseInput,
      idvInr: 100000,
      estimate: [{ item: 'Everything', part_type: 'labour', amount_inr: 75000 }],
    })
    expect(result.totalLossCandidate).toBe(false)
    expect(result.payableInr).toBe(74000)
  })

  it('clamps the payout to [0, IDV]', () => {
    const tiny = computePayout({ ...baseInput, estimate: [{ item: 'Wiper', part_type: 'glass', amount_inr: 800 }] })
    expect(tiny.payableInr).toBe(0)
  })
})

describe('M-9 NCB at stake', () => {
  it('rounds to the nearest rupee', () => {
    expect(ncbAtStakeInr(45, 8500)).toBe(3825) // PC-7
    expect(ncbAtStakeInr(50, 8000)).toBe(4000)
    expect(ncbAtStakeInr(0, 22000)).toBe(0)
  })
})
