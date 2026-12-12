/**
 * Level 2 integration test: the seven practice claims through the real API,
 * compared with the scorer's exact semantics (check_practice.py): reset before
 * each claim, then status/notifications exact, flags/missing_documents as
 * sorted sets, payout within a rupee. Plus the SLA self-test on the seed data
 * and both R6 follow-through paths.
 */
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type http from 'node:http'
import app from '../app.js'
import { db } from '../db.js'
import { seedDatabase } from '../seed.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const practice = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'seed', 'practice_claims.json'), 'utf-8')) as {
  claims: { claim_id: string; [key: string]: unknown }[]
}
const expectedFile = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'seed', 'practice_expected.json'), 'utf-8')) as {
  expected: { claim_id: string; status: string; flags: string[]; estimated_payable_inr: number; missing_documents: string[]; notifications: string[] }[]
}
const claimsById = new Map(practice.claims.map((c) => [c.claim_id as string, c]))

let server: http.Server
let base: string

beforeAll(() => {
  seedDatabase()
  server = app.listen(0)
  base = `http://localhost:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
})

async function post(pathname: string, body: unknown = {}): Promise<{ status: number; json: any }> {
  const res = await fetch(base + pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, json: (await res.json()) as any }
}

async function get(pathname: string): Promise<{ status: number; json: any }> {
  const res = await fetch(base + pathname)
  return { status: res.status, json: (await res.json()) as any }
}

describe('the seven practice claims (scorer semantics: fresh reset each)', () => {
  for (const exp of expectedFile.expected) {
    it(`${exp.claim_id} -> ${exp.status}`, async () => {
      seedDatabase()
      const res = await post('/api/claims', claimsById.get(exp.claim_id))
      expect(res.status).toBe(201)
      expect(res.json.claim_id).toBe(exp.claim_id)
      expect(res.json.status).toBe(exp.status)
      expect([...res.json.flags].sort()).toEqual([...exp.flags].sort())
      expect(Math.abs(res.json.estimated_payable_inr - exp.estimated_payable_inr)).toBeLessThanOrEqual(1)
      expect([...res.json.missing_documents].sort()).toEqual([...exp.missing_documents].sort())
      expect(res.json.notifications).toEqual(exp.notifications)

      // The outbox rows behind the returned template names exist too.
      const templates = (
        db.prepare('SELECT template FROM notifications WHERE claim_id = ? ORDER BY id').all(exp.claim_id) as { template: string }[]
      ).map((r) => r.template)
      expect(templates).toEqual(exp.notifications)

      // The engine's one-line reason is on the audit trail for every claim.
      const triaged = db.prepare("SELECT detail FROM claim_events WHERE claim_id = ? AND type = 'TRIAGED'").get(exp.claim_id) as any
      expect(triaged.detail).toMatch(/^R\d:/)
    })
  }

  it('R2 returns no missing documents when an exclusion wins before the document check', async () => {
    seedDatabase()
    const pc1 = claimsById.get('PC-1')!
    const claim = {
      ...pc1,
      claim_id: 'TEST-R2-MISSING-DOCS',
      documents_submitted: [],
      declarations: { ...(pc1.declarations as object), cause: 'mechanical_breakdown' },
    }

    const res = await post('/api/claims', claim)

    expect(res.status).toBe(201)
    expect(res.json.status).toBe('REJECT_RECOMMENDED')
    expect(res.json.estimated_payable_inr).toBe(0)
    expect(res.json.missing_documents).toEqual([])
  })
})

describe('B5 SLA self-test on the seed data (now = 2026-12-12T18:00:00)', () => {
  it('fires exactly the three expected actions and nothing else', async () => {
    seedDatabase()
    const res = await post('/api/admin/run-sla', { now: '2026-12-12T18:00:00' })
    expect(res.status).toBe(200)
    expect(res.json.actions).toEqual([
      { claim_id: 'CL-0111', action: 'REMINDER_SENT' }, // S1: 80h since last reminder -> reminder 2 of 3
      { claim_id: 'CL-0113', action: 'AUTO_CLOSED' }, // S2: 3 reminders + 22 days
      { claim_id: 'CL-0115', action: 'SLA_BREACH' }, // S3: 57h in MANUAL_REVIEW (> 48h)
    ])
  })

  it('applies the side effects: reminder bookkeeping without touching status_updated_at, close + notify, breach to ops lead', async () => {
    seedDatabase()
    await post('/api/admin/run-sla', { now: '2026-12-12T18:00:00' })

    // S1: reminders_sent 1 -> 2, last_reminder_at stamped, status_updated_at untouched (decision #19).
    const cl0111 = db.prepare('SELECT status, status_updated_at, reminders_sent, last_reminder_at FROM claims WHERE claim_id = ?').get('CL-0111') as any
    expect(cl0111).toMatchObject({
      status: 'DOCS_PENDING',
      status_updated_at: '2026-12-08T10:00:00',
      reminders_sent: 2,
      last_reminder_at: '2026-12-12T18:00:00',
    })
    expect((db.prepare("SELECT template FROM notifications WHERE claim_id = 'CL-0111' AND template = 'REMINDER'").get() as any)).toBeDefined()

    // S2: closed, and the customer was told.
    const cl0113 = db.prepare('SELECT status, status_updated_at FROM claims WHERE claim_id = ?').get('CL-0113') as any
    expect(cl0113).toMatchObject({ status: 'AUTO_CLOSED', status_updated_at: '2026-12-12T18:00:00' })
    expect(db.prepare("SELECT to_role, template FROM notifications WHERE claim_id = 'CL-0113' AND template = 'AUTO_CLOSED'").get() as any).toMatchObject({ to_role: 'customer' })

    // S3: the ops lead got the breach alert, and the claim itself is untouched.
    const breach = db.prepare("SELECT to_role, template FROM notifications WHERE claim_id = 'CL-0115' AND template = 'SLA_BREACH'").get() as any
    expect(breach).toMatchObject({ to_role: 'ops_lead' })
    const cl0115 = db.prepare('SELECT status, status_updated_at FROM claims WHERE claim_id = ?').get('CL-0115') as any
    expect(cl0115).toMatchObject({ status: 'MANUAL_REVIEW', status_updated_at: '2026-12-10T09:00:00' })
  })

  it('is idempotent for S1/S2: a second run at the same moment only repeats the S3 breach', async () => {
    seedDatabase()
    await post('/api/admin/run-sla', { now: '2026-12-12T18:00:00' })
    const second = await post('/api/admin/run-sla', { now: '2026-12-12T18:00:00' })
    // CL-0111 was just reminded (0h since), CL-0113 is now closed; CL-0115 is still breached.
    expect(second.json.actions).toEqual([{ claim_id: 'CL-0115', action: 'SLA_BREACH' }])
  })

  it('closes CL-0114 the moment its 15 days are up (3 reminders, 11.3 days at 18:00)', async () => {
    seedDatabase()
    const res = await post('/api/admin/run-sla', { now: '2026-12-16T18:00:00' })
    const cl0114 = res.json.actions.filter((a: any) => a.claim_id === 'CL-0114')
    expect(cl0114).toEqual([{ claim_id: 'CL-0114', action: 'AUTO_CLOSED' }])
  })
})

describe('R6 follow-through: the customer decides (PO-confirmed flow)', () => {
  it('Continue re-triages with R6 acknowledged: PC-7 -> FAST_TRACK_APPROVED at ₹3,300', async () => {
    seedDatabase()
    const filed = await post('/api/claims', claimsById.get('PC-7'))
    expect(filed.json.status).toBe('CUSTOMER_CONFIRMATION_PENDING')

    const res = await post('/api/claims/PC-7/ncb-decision', { decision: 'CONTINUE' })
    expect(res.status).toBe(200)
    expect(res.json.status).toBe('FAST_TRACK_APPROVED')
    expect(res.json.estimated_payable_inr).toBe(3300)
    expect(res.json.approved_amount_inr).toBe(3300)
    expect(res.json.ncb_decision).toBe('CONTINUE')

    const triaged = (db.prepare("SELECT detail FROM claim_events WHERE claim_id = 'PC-7' AND type = 'TRIAGED' ORDER BY id DESC").get() as any).detail
    expect(triaged).toMatch(/^R7: payout ₹3,300 ≤ ₹25,000, network garage → fast track \(R6 advisory acknowledged\)$/)
    expect(db.prepare("SELECT template FROM notifications WHERE claim_id = 'PC-7' AND template = 'APPROVED'").get() as any).toBeDefined()
  })

  it('Decline withdraws the claim to protect the NCB', async () => {
    seedDatabase()
    await post('/api/claims', claimsById.get('PC-7'))
    const res = await post('/api/claims/PC-7/ncb-decision', { decision: 'DECLINED' })
    expect(res.status).toBe(200)
    expect(res.json.status).toBe('WITHDRAWN')
    expect(res.json.ncb_decision).toBe('DECLINED')
    const event = db.prepare("SELECT detail FROM claim_events WHERE claim_id = 'PC-7' AND type = 'NCB_DECISION'").get() as any
    expect(event.detail).toMatch(/withdrawn/)
  })

  it('guards: unknown claim 404, non-pending claim 409, second decision 409, invalid body 400', async () => {
    seedDatabase()
    expect((await post('/api/claims/NOPE/ncb-decision', { decision: 'CONTINUE' })).status).toBe(404)
    // CL-0115 is MANUAL_REVIEW in the seed: nothing to decide there.
    expect((await post('/api/claims/CL-0115/ncb-decision', { decision: 'CONTINUE' })).json.error.code).toBe('NCB_NOT_PENDING')
    expect((await post('/api/claims/PC-7/ncb-decision', { decision: 'MAYBE' })).status).toBe(400)

    await post('/api/claims', claimsById.get('PC-7'))
    await post('/api/claims/PC-7/ncb-decision', { decision: 'DECLINED' })
    const second = await post('/api/claims/PC-7/ncb-decision', { decision: 'CONTINUE' })
    expect(second.json.error.code).toBe('NCB_ALREADY_DECIDED')
  })
})

describe('the engine surfaces its reasoning through the detail API', () => {
  it('exposes engine_decision and the estimate to both UIs', async () => {
    seedDatabase()
    await post('/api/claims', claimsById.get('PC-3'))
    const res = await get('/api/claims/PC-3')
    expect(res.json.engine_decision.reason).toMatch(/^R5: reported more than 7 days after the incident — manual review$/)
    expect(res.json.engine_decision.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/)
    expect(res.json.estimated_payable_inr).toBe(9000)
    expect(res.json.flags).toEqual(['LATE_INTIMATION'])
  })
})
