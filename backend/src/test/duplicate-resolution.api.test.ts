import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type http from 'node:http'
import app from '../app.js'
import { seedDatabase } from '../seed.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const practice = JSON.parse(
  fs.readFileSync(path.join(here, '..', '..', 'seed', 'practice_claims.json'), 'utf-8'),
) as { claims: any[] }
const pc1 = practice.claims.find((c) => c.claim_id === 'PC-1')!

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

async function post(pathname: string, body: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(base + pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, json: (await res.json()) as any }
}

async function patch(pathname: string, body: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(base + pathname, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, json: (await res.json()) as any }
}

async function get(pathname: string): Promise<any> {
  const res = await fetch(base + pathname)
  return (await res.json()) as any
}

// Decision #55: a human approving one claim prepares the rejection of its live
// duplicate siblings (REJECT_RECOMMENDED + D1 line + ops-lead notification);
// the customer is told only when a human confirms — B4's rule. The engine's
// ladder already guarantees a duplicate can never auto-approve (R5 beats R7).
describe('duplicate resolution (decision #55)', () => {
  it('the engine parks both claims of a pair — a duplicate can never auto-approve', async () => {
    // A: PC-1's facts reported 8 days late → LATE_INTIMATION → R5 MANUAL_REVIEW.
    const a = await post('/api/claims', { ...pc1, claim_id: 'DUP-A', reported_at: '2026-12-09T10:00:00' })
    expect(a.status).toBe(201)
    expect(a.json.status).toBe('MANUAL_REVIEW')
    expect(a.json.flags).toEqual(['LATE_INTIMATION'])

    // B: same policy, incident one day later, reported on time, ₹6,750 payout at a
    // network garage — every R7 condition holds, but A is live within 3 days.
    const b = await post('/api/claims', { ...pc1, claim_id: 'DUP-B', incident_date: '2026-12-02', reported_at: '2026-12-02T10:00:00' })
    expect(b.status).toBe(201)
    expect(b.json.flags).toEqual(['DUPLICATE_SUSPECTED'])
    expect(b.json.status).toBe('MANUAL_REVIEW') // R5 wins over R7 — first match wins
  })

  it('a human approving one claim prepares the rejection of its live sibling', async () => {
    const approved = await patch('/api/claims/DUP-A/status', { status: 'APPROVED', note: 'Verified — genuine incident' })
    expect(approved.status).toBe(200)

    const b = await get('/api/claims/DUP-B')
    expect(b.status).toBe('REJECT_RECOMMENDED')
    expect(b.flags).toContain('DUPLICATE_SUSPECTED')
    expect(b.engine_decision.reason).toContain('D1')
    expect(b.engine_decision.reason).toContain('DUP-A')

    // Ops is told; the customer is not — B4: no rejection reaches the customer before a human confirms.
    const opsRows = b.notifications.filter((n: any) => n.to_role === 'ops_lead')
    expect(opsRows).toHaveLength(1)
    expect(opsRows[0].template).toBe('DUPLICATE_RESOLUTION')
    expect(JSON.parse(opsRows[0].payload)).toEqual({ claim_id: 'DUP-B', duplicate_of: 'DUP-A' })
    const customerRows = b.notifications.filter((n: any) => n.to_role === 'customer')
    expect(customerRows.map((n: any) => n.template)).toEqual(['ACK'])
  })

  it("confirming the rejection is when the customer is told — with the duplicate's why", async () => {
    const rejected = await patch('/api/claims/DUP-B/status', { status: 'REJECTED', note: 'Duplicate of DUP-A' })
    expect(rejected.status).toBe(200)
    expect(rejected.json.status).toBe('REJECTED')

    const rejectedRow = rejected.json.notifications
      .filter((n: any) => n.to_role === 'customer')
      .find((n: any) => n.template === 'REJECTED')
    expect(JSON.parse(rejectedRow.payload)).toEqual({ claim_id: 'DUP-B', duplicate_of: 'DUP-A' })
  })

  it('guards: re-approving the same claim is a no-op and prepares nothing new', async () => {
    const again = await patch('/api/claims/DUP-A/status', { status: 'APPROVED' })
    expect(again.status).toBe(200)
    // DUP-A has no live sibling of its own, and the dead (REJECTED) sibling can never be re-prepared.
    const feed = await get('/api/notifications')
    const dupAOpsRows = feed.notifications.filter((n: any) => n.claim_id === 'DUP-A' && n.to_role === 'ops_lead')
    expect(dupAOpsRows).toHaveLength(0)
    const dupBResolutionRows = feed.notifications.filter(
      (n: any) => n.claim_id === 'DUP-B' && n.template === 'DUPLICATE_RESOLUTION',
    )
    expect(dupBResolutionRows).toHaveLength(1) // not duplicated by the second approval
  })
})
