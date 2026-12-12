import { describe, expect, it } from 'vitest'
import { evaluateSla, hoursBetween } from '../engine/sla.js'

const docsPending = { claim_id: 'CL-X', status: 'DOCS_PENDING', status_updated_at: '2026-12-01T10:00:00', reminders_sent: 0, last_reminder_at: null as string | null }
const manualReview = { claim_id: 'CL-Y', status: 'MANUAL_REVIEW', status_updated_at: '2026-12-01T10:00:00', reminders_sent: 0, last_reminder_at: null as string | null }

describe('B5 S1 — document reminders', () => {
  it('fires at exactly 72h since the status change (inclusive) and not at 71:59', () => {
    expect(evaluateSla({ ...docsPending }, '2026-12-04T09:59:00')).toBeNull()
    expect(evaluateSla({ ...docsPending }, '2026-12-04T10:00:00')?.action).toBe('REMINDER_SENT')
  })

  it('clocks from the last reminder once one exists (72h since reminder, not since status change)', () => {
    const row = { ...docsPending, reminders_sent: 1, last_reminder_at: '2026-12-03T10:00:00' }
    expect(evaluateSla(row, '2026-12-06T09:59:00')).toBeNull()
    expect(evaluateSla(row, '2026-12-06T10:00:00')?.action).toBe('REMINDER_SENT')
  })

  it('stops offering reminders at 3 sent (S1 is done; S2 waits for the 15 days)', () => {
    const row = { ...docsPending, reminders_sent: 3, last_reminder_at: '2026-12-09T10:00:00' }
    expect(evaluateSla(row, '2026-12-12T18:00:00')?.action ?? null).toBeNull() // 3 reminders, 0 days — S2 needs 15
  })
})

describe('B5 S2 — auto-close', () => {
  it('closes at 15 days since status_updated_at with 3 reminders; 14d23h is not enough', () => {
    const row = { ...docsPending, reminders_sent: 3, last_reminder_at: '2026-11-29T10:00:00' }
    expect(evaluateSla(row, '2026-12-16T09:59:00')).toBeNull()
    expect(evaluateSla(row, '2026-12-16T10:00:00')?.action).toBe('AUTO_CLOSED')
  })

  it('a claim with fewer than 3 reminders is never auto-closed, however old', () => {
    const row = { ...docsPending, reminders_sent: 2, status_updated_at: '2026-10-01T10:00:00' }
    // Old claim, < 3 reminders: S1 has already fired a reminder this run (>= 72h since last reminder).
    expect(evaluateSla(row, '2026-12-12T18:00:00')?.action).toBe('REMINDER_SENT')
  })
})

describe('B5 S3 — SLA breach on review statuses', () => {
  it('breaches only past 48h and repeats on every run while the condition holds', () => {
    expect(evaluateSla(manualReview, '2026-12-03T10:00:00')).toBeNull() // exactly 48h
    expect(evaluateSla(manualReview, '2026-12-03T10:00:01')?.action).toBe('SLA_BREACH')
    expect(evaluateSla(manualReview, '2026-12-05T10:00:00')?.action).toBe('SLA_BREACH') // repeats
  })

  it('ignores every other status', () => {
    for (const status of ['FAST_TRACK_APPROVED', 'APPROVED', 'SETTLED', 'REJECT_RECOMMENDED', 'CUSTOMER_CONFIRMATION_PENDING', 'REJECTED', 'AUTO_CLOSED', 'WITHDRAWN']) {
      expect(evaluateSla({ ...manualReview, status, status_updated_at: '2025-01-01T00:00:00' }, '2026-12-12T18:00:00')).toBeNull()
    }
  })
})

describe('IST stamp math is timezone-independent', () => {
  it('hoursBetween parses wall-clock stamps without a suffix', () => {
    expect(hoursBetween('2026-12-09T10:00:00', '2026-12-12T18:00:00')).toBe(80)
    expect(hoursBetween('2026-11-20T10:00:00', '2026-12-12T18:00:00')).toBe(536)
  })
})
