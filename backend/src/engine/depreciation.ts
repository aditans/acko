/**
 * M-4 depreciation. Pure functions; dates are 'YYYY-MM-DD' strings.
 * No database access — callers pass plain data in.
 */

/** Fixed depreciation rates in percent (M-4). Metal depends on car age, 'total' is not a repair line. */
const FIXED_RATE_PERCENT: Record<string, number> = {
  plastic: 50,
  rubber: 50,
  fibreglass: 30,
  glass: 0,
  paint: 25,
  labour: 0,
}

/**
 * Car age in full months from first_registration_date to incident_date.
 * A month counts only once its day-of-month has been reached:
 * reg 2024-08-10, incident 2026-08-09 -> 23 months (not 24).
 */
export function carAgeMonths(firstRegistrationDate: string, incidentDate: string): number {
  const [fy, fm, fd] = firstRegistrationDate.split('-').map(Number)
  const [iy, im, id] = incidentDate.split('-').map(Number)
  const months = iy * 12 + im - (fy * 12 + fm)
  return Math.max(0, id >= fd ? months : months - 1)
}

/** Metal depreciation percent by car age in full months (M-4 table). */
export function metalRatePercent(months: number): number {
  if (months <= 6) return 0
  if (months <= 12) return 5
  if (months <= 24) return 10
  if (months <= 36) return 15
  if (months <= 48) return 25
  if (months <= 60) return 35
  return 40
}

/**
 * Depreciation percent for one estimate line given the car's age in full months.
 * 'total' never goes through line math (theft pays from IDV), so it rates 0 here.
 */
export function lineRatePercent(partType: string, ageMonths: number): number {
  if (partType === 'metal') return metalRatePercent(ageMonths)
  if (partType === 'total') return 0
  return FIXED_RATE_PERCENT[partType] ?? 0
}

/** A line's payable amount after depreciation. Fractions are kept — rounding happens once, at the end. */
export function amountAfterDepreciation(amountInr: number, ratePercent: number): number {
  return (amountInr * (100 - ratePercent)) / 100
}
