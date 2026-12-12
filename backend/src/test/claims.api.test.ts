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

async function post(pathname: string, body: unknown = {}): Promise<{ status: number; json: any }> {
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

async function get(pathname: string): Promise<{ status: number; json: any }> {
  const res = await fetch(base + pathname)
  return { status: res.status, json: (await res.json()) as any }
}

describe('POST /api/claims (filing + Level 2 engine)', () => {
  it('files a claim, records documents/lines, logs FILED + TRIAGED, writes ACK + APPROVED to the outbox', async () => {
    const res = await post('/api/claims', pc1)
    expect(res.status).toBe(201)
    // The engine's hand-traced PC-1 expectation (practice_expected.json).
    expect(res.json).toEqual({
      claim_id: 'PC-1',
      status: 'FAST_TRACK_APPROVED',
      flags: [],
      estimated_payable_inr: 6750,
      missing_documents: [],
      notifications: ['ACK', 'APPROVED'],
    })

    const docs = (db.prepare('SELECT doc_type FROM claim_documents WHERE claim_id = ? ORDER BY doc_type').all('PC-1') as any[]).map((d) => d.doc_type)
    expect(docs).toEqual([...pc1.documents_submitted].sort())
    const lines = db.prepare('SELECT COUNT(*) AS n FROM claim_estimate_lines WHERE claim_id = ?').get('PC-1') as { n: number }
    expect(lines.n).toBe(pc1.estimate.length)
    const event = db.prepare("SELECT type, actor FROM claim_events WHERE claim_id = ? AND type = 'FILED'").get('PC-1') as any
    expect(event).toMatchObject({ type: 'FILED', actor: 'customer' })
    const ack = db.prepare("SELECT template FROM notifications WHERE claim_id = ? AND template = 'ACK'").get('PC-1') as any
    expect(ack).toBeDefined()
    // The engine shows its work: a TRIAGED event with the one-line reason, and the
    // fast-track amount lands in approved_amount_inr (matches the seed convention).
    const triaged = db.prepare("SELECT detail FROM claim_events WHERE claim_id = ? AND type = 'TRIAGED'").get('PC-1') as any
    expect(triaged.detail).toMatch(/^R7: payout ₹6,750 ≤ ₹25,000, network garage → fast track$/)
    const stored = db.prepare('SELECT status, approved_amount_inr, estimated_payable_inr FROM claims WHERE claim_id = ?').get('PC-1') as any
    expect(stored).toMatchObject({ status: 'FAST_TRACK_APPROVED', approved_amount_inr: 6750, estimated_payable_inr: 6750 })
    const approvedNotif = db.prepare("SELECT template FROM notifications WHERE claim_id = ? AND template = 'APPROVED'").get('PC-1') as any
    expect(approvedNotif).toBeDefined()
  })

  it('rejects an invalid body with 400', async () => {
    const res = await post('/api/claims', { claim_id: 'X-1' })
    expect(res.status).toBe(400)
    expect(res.json.error.code).toBe('INVALID_CLAIM')
  })

  it('rejects an unknown policy or garage with 400', async () => {
    expect((await post('/api/claims', { ...pc1, claim_id: 'X-2', policy_no: 'MP-9999' })).json.error.code).toBe('POLICY_NOT_FOUND')
    expect((await post('/api/claims', { ...pc1, claim_id: 'X-3', garage_id: 'G-99' })).json.error.code).toBe('GARAGE_NOT_FOUND')
  })

  it('rejects a duplicate claim_id with 409', async () => {
    const res = await post('/api/claims', pc1)
    expect(res.status).toBe(409)
  })

  it('generates a claim_id and reported_at for customer filings that omit them', async () => {
    const { claim_id, ...withoutId } = pc1
    const res = await post('/api/claims', withoutId)
    expect(res.status).toBe(201)
    expect(res.json.claim_id).toMatch(/^CL-\d{4}$/)
    const stored = db.prepare('SELECT reported_at FROM claims WHERE claim_id = ?').get(res.json.claim_id) as any
    expect(stored.reported_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/)
  })
})

describe('ops queue + detail', () => {
  it('filters by status and free-text search', async () => {
    const fastTrack = await get('/api/claims?status=FAST_TRACK_APPROVED')
    expect(fastTrack.json.claims.some((c: any) => c.claim_id === 'PC-1')).toBe(true)
    const search = await get('/api/claims?q=CL-0116')
    expect(search.json.claims).toHaveLength(1)
    expect(search.json.claims[0].reg_no).toBe('KA-03-LM-4321')
  })

  it('filters by flag', async () => {
    db.prepare('INSERT INTO claim_flags (claim_id, flag) VALUES (?, ?)').run('CL-0115', 'DUPLICATE_SUSPECTED')
    const flagged = await get('/api/claims?flag=DUPLICATE_SUSPECTED')
    expect(flagged.json.claims.map((c: any) => c.claim_id)).toContain('CL-0115')
    const row = flagged.json.claims.find((c: any) => c.claim_id === 'CL-0115')
    expect(row.flags).toEqual(['DUPLICATE_SUSPECTED'])
    const unflagged = await get('/api/claims?status=FAST_TRACK_APPROVED')
    expect(unflagged.json.claims.find((c: any) => c.claim_id === 'PC-1').flags).toEqual([])
  })

  it('filters by a multi-status group (closed = REJECTED, AUTO_CLOSED, WITHDRAWN)', async () => {
    await patch('/api/claims/CL-0113/status', { status: 'AUTO_CLOSED', note: '3 reminders, 15 days elapsed' })
    const closed = await get('/api/claims?status=REJECTED,AUTO_CLOSED,WITHDRAWN')
    const ids = closed.json.claims.map((c: any) => c.claim_id).sort()
    expect(ids).toEqual(['CL-0105', 'CL-0113'])
  })

  it('summarises the whole queue independent of filters', async () => {
    seedDatabase() // deterministic baseline; earlier tests in this file filed/mutated claims
    const summary = await get('/api/claims/summary')
    expect(summary.json).toEqual({ needs_action: 2, docs_pending: 4, closed: 1, approved: 6, total: 13 })
    seedDatabase() // leave later suites a clean state
  })

  it('returns full claim detail: policy, garage, documents, estimate, empty history for seeds', async () => {
    const res = await get('/api/claims/CL-0116')
    expect(res.status).toBe(200)
    expect(res.json.policy).toMatchObject({ policy_no: 'MP-1006', holder_first_name: 'Neha' })
    expect(res.json.garage).toMatchObject({ garage_id: 'G-01', network: true })
    expect(res.json.documents).toHaveLength(4)
    expect(res.json.estimate).toHaveLength(1)
    expect(res.json.flags).toEqual([])
    expect(res.json.events).toEqual([])
    expect(res.json.notifications).toEqual([])
  })

  it('404s for an unknown claim', async () => {
    expect((await get('/api/claims/NOPE')).status).toBe(404)
  })
})

describe('ops actions: status + notes (audit trail)', () => {
  it('records a status change with actor, before/after and note; notifies customer on confirmed rejection', async () => {
    const before = (await get('/api/claims/CL-0115')).json
    const res = await patch('/api/claims/CL-0115/status', { status: 'REJECTED', note: 'Exclusion confirmed after review' })
    expect(res.status).toBe(200)
    expect(res.json.status).toBe('REJECTED')
    expect(res.json.status_updated_at >= before.status_updated_at).toBe(true)

    const event = db.prepare("SELECT at, actor, type, detail FROM claim_events WHERE claim_id = 'CL-0115' ORDER BY id DESC").get() as any
    expect(event).toMatchObject({ actor: 'ops', type: 'STATUS_CHANGED' })
    expect(event.detail).toContain('MANUAL_REVIEW -> REJECTED')
    expect(event.detail).toContain('Exclusion confirmed')

    const notif = db.prepare("SELECT to_role, template FROM notifications WHERE claim_id = 'CL-0115' ORDER BY id DESC").get() as any
    expect(notif).toMatchObject({ to_role: 'customer', template: 'REJECTED' })
  })

  it('rejects an invalid status with 400', async () => {
    expect((await patch('/api/claims/CL-0115/status', { status: 'NOT_A_STATUS' })).status).toBe(400)
  })

  it('adds an ops note as an event', async () => {
    const res = await post('/api/claims/CL-0115/notes', { note: 'Called customer, FIR copy on the way' })
    expect(res.status).toBe(201)
    const event = db.prepare("SELECT detail FROM claim_events WHERE claim_id = 'CL-0115' ORDER BY id DESC").get() as any
    expect(event.detail).toBe('Called customer, FIR copy on the way')
  })
})

describe('directory', () => {
  it('looks up a policy by number + registration (case-insensitive reg)', async () => {
    const ok = await get('/api/policies/lookup?policy_no=MP-1001&reg_no=ka-01-ab-1234')
    expect(ok.status).toBe(200)
    expect(ok.json).toMatchObject({ policy_no: 'MP-1001', holder_first_name: 'Arjun', zero_dep_addon: true })
  })

  it('404s when registration does not match the policy', async () => {
    expect((await get('/api/policies/lookup?policy_no=MP-1001&reg_no=KA-01-ZZ-0000')).status).toBe(404)
    expect((await get('/api/policies/lookup?policy_no=MP-1001')).status).toBe(400)
  })

  it('lists all garages with network flags', async () => {
    const res = await get('/api/garages')
    expect(res.json.garages).toHaveLength(11)
    const outOfNetwork = res.json.garages.filter((g: any) => !g.network)
    expect(outOfNetwork.map((g: any) => g.garage_id)).toEqual(['G-02'])
  })
})
