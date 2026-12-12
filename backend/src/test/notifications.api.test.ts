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
const pc7 = practice.claims.find((c) => c.claim_id === 'PC-7')!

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

describe('GET /api/notifications (the automation console feed)', () => {
  it('starts empty on fresh seed data — seed claims carry no outbox rows', async () => {
    const res = await get('/api/notifications')
    expect(res.status).toBe(200)
    expect(res.json.notifications).toEqual([])
  })

  it('shows filing notifications with their payloads, joined with the holder', async () => {
    await post('/api/claims', pc7)
    const res = await get('/api/notifications')
    expect(res.status).toBe(200)
    const rows = res.json.notifications
    // Newest first: the NCB_ADVISORY is written right after the ACK.
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ claim_id: 'PC-7', to_role: 'customer', template: 'NCB_ADVISORY' })
    expect(JSON.parse(rows[0].payload)).toEqual({ payout_inr: 3300, ncb_at_stake_inr: 3825 })
    expect(rows[1]).toMatchObject({ claim_id: 'PC-7', to_role: 'customer', template: 'ACK' })

    // The holder join mirrors the claim detail's own policy — no hard-coded name.
    const detail = await get('/api/claims/PC-7')
    expect(rows[0].holder_first_name).toBe(detail.json.policy.holder_first_name)
    expect(rows[0].claim_status).toBe('CUSTOMER_CONFIRMATION_PENDING')
  })

  it("shows the SLA job's writes, including the ops-lead breach row", async () => {
    const sla = await post('/api/admin/run-sla', { now: '2026-12-12T18:00:00' })
    expect(sla.json.actions).toHaveLength(3)

    const res = await get('/api/notifications')
    const rows = res.json.notifications
    // Newest first: the three SLA rows, then NCB_ADVISORY, then ACK.
    expect(rows.slice(0, 3).map((r: any) => [r.claim_id, r.to_role, r.template])).toEqual([
      ['CL-0115', 'ops_lead', 'SLA_BREACH'],
      ['CL-0113', 'customer', 'AUTO_CLOSED'],
      ['CL-0111', 'customer', 'REMINDER'],
    ])
    // A breach is an alert, not a status change — CL-0115 is still in review.
    expect(rows[0]).toMatchObject({ claim_status: 'MANUAL_REVIEW' })
    // CL-0111 already had 1 reminder in the seed — this sweep writes the second.
    expect(JSON.parse(rows[2].payload)).toMatchObject({ reminders_sent: 2 })
  })
})
