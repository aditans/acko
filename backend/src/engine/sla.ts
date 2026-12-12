/**
 * B5 SLA job — S1 reminders, S2 auto-close, S3 breach alerts — evaluated
 * against a passed `now` ('YYYY-MM-DDTHH:mm:ss', IST, no suffix). The decision
 * is pure; the caller applies the writes. Reminders never touch
 * status_updated_at (decision #19); S3 repeats on every run while the
 * condition holds (decision #20). Pure.
 */

export const REMINDER_INTERVAL_HOURS = 72
export const AUTO_CLOSE_DAYS = 15
export const BREACH_HOURS = 48

/** Parse an IST wall-clock stamp without a suffix as a fixed instant (TZ-independent). */
export function parseIstStamp(stamp: string): number {
  const [date, time = '00:00:00'] = stamp.split('T')
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm, ss] = time.split(':').map(Number)
  return Date.UTC(y, m - 1, d, hh, mm, ss ?? 0)
}

export function hoursBetween(stampA: string, stampB: string): number {
  return (parseIstStamp(stampB) - parseIstStamp(stampA)) / 3_600_000
}

export interface SlaCandidate {
  claim_id: string
  status: string
  status_updated_at: string
  reminders_sent: number
  last_reminder_at: string | null
}

export interface SlaOutcome {
  claim_id: string
  action: 'REMINDER_SENT' | 'AUTO_CLOSED' | 'SLA_BREACH'
  /** One auditable line explaining the decision, in the same style as triage reasons. */
  detail: string
}

/** S1/S2/S3 for one claim, or null. At most one action per claim per run (the rules are status-disjoint). */
export function evaluateSla(row: SlaCandidate, now: string): SlaOutcome | null {
  if (row.status === 'DOCS_PENDING') {
    // S2: 3 reminders already sent and at least 15 days since status_updated_at → close it.
    if (row.reminders_sent >= 3) {
      const days = hoursBetween(row.status_updated_at, now) / 24
      if (days >= AUTO_CLOSE_DAYS) {
        return {
          claim_id: row.claim_id,
          action: 'AUTO_CLOSED',
          detail: `S2: DOCS_PENDING with ${row.reminders_sent} reminders and ${days.toFixed(1)} days elapsed (≥ 15) → auto-closed`,
        }
      }
      return null
    }
    // S1: fewer than 3 reminders and ≥ 72h since the last reminder (or since the status change if none).
    const since = row.last_reminder_at && parseIstStamp(row.last_reminder_at) > parseIstStamp(row.status_updated_at)
      ? row.last_reminder_at
      : row.status_updated_at
    const hours = hoursBetween(since, now)
    if (hours >= REMINDER_INTERVAL_HOURS) {
      return {
        claim_id: row.claim_id,
        action: 'REMINDER_SENT',
        detail: `S1: DOCS_PENDING, ${hours.toFixed(1)}h since last touch (≥ 72h) → reminder ${row.reminders_sent + 1} of 3`,
      }
    }
    return null
  }

  if (row.status === 'MANUAL_REVIEW' || row.status === 'SENIOR_REVIEW') {
    const hours = hoursBetween(row.status_updated_at, now)
    if (hours > BREACH_HOURS) {
      return {
        claim_id: row.claim_id,
        action: 'SLA_BREACH',
        detail: `S3: ${hours.toFixed(1)}h in ${row.status} (> 48h) → SLA breach alert to ops lead`,
      }
    }
  }

  return null
}
