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

async function post(pathname: string, body: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(base + pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, json: (await res.json()) as any }
}

describe('POST /api/claims/:claimId/documents (R3 follow-through)', () => {
  it('partial submission keeps the claim DOCS_PENDING and never moves the SLA clock', async () => {
    const filed = await post('/api/claims', { ...pc1, documents_submitted: ['RC', 'DRIVING_LICENCE'] })
    expect(filed.status).toBe(201)
    expect(filed.json).toMatchObject({ status: 'DOCS_PENDING', estimated_payable_inr: 6750, flags: [] })

    const before = await fetch(`${base}/api/claims/PC-1`).then((r) => r.json())
    const partial = await post('/api/claims/PC-1/documents', { documents: ['REPAIR_ESTIMATE'] })
    expect(partial.status).toBe(200)
    expect(partial.json.status).toBe('DOCS_PENDING')
    expect(partial.json.documents).toContain('REPAIR_ESTIMATE')
    expect(partial.json.documents).not.toContain('PHOTOS')
    // A provided document is not a status change — the SLA clock is untouched (decision #19).
    expect(partial.json.status_updated_at).toBe(before.status_updated_at)
    // The updated B4 row: only PHOTOS is still missing (newest first).
    const docsMissing = partial.json.notifications.filter((n: any) => n.template === 'DOCS_MISSING')
    expect(JSON.parse(docsMissing[0].payload)).toEqual({ missing_documents: ['PHOTOS'] })
    expect(JSON.parse(docsMissing[1].payload)).toEqual({ missing_documents: ['PHOTOS', 'REPAIR_ESTIMATE'] })
  })

  it('is idempotent: re-sending an already-provided document writes nothing new', async () => {
    const before = await fetch(`${base}/api/claims/PC-1`).then((r) => r.json())
    const again = await post('/api/claims/PC-1/documents', { documents: ['REPAIR_ESTIMATE'] })
    expect(again.status).toBe(200)
    expect(again.json.status).toBe('DOCS_PENDING') // still waiting on PHOTOS
    expect(again.json.events).toHaveLength(before.events.length)
    expect(again.json.notifications).toHaveLength(before.notifications.length)
  })

  it('completing the documents re-triages on the same facts — R7 fast track with the APPROVED message', async () => {
    const done = await post('/api/claims/PC-1/documents', { documents: ['PHOTOS'] })
    expect(done.status).toBe(200)
    expect(done.json.status).toBe('FAST_TRACK_APPROVED')
    expect(done.json.approved_amount_inr).toBe(6750)
    expect(done.json.status_updated_at).not.toBe(done.json.reported_at)

    const triaged = done.json.events[0]
    expect(triaged.type).toBe('TRIAGED')
    expect(triaged.detail).toContain('R7')
    const approved = done.json.notifications.filter((n: any) => n.template === 'APPROVED')[0]
    expect(JSON.parse(approved.payload)).toEqual({ amount_inr: 6750 })
  })

  it('guards: 409 once the claim has moved on, 404 unknown claim, 400 invalid document', async () => {
    const moved = await post('/api/claims/PC-1/documents', { documents: ['RC'] })
    expect(moved.status).toBe(409)
    expect(moved.json.error.code).toBe('DOCS_NOT_PENDING')

    const unknown = await post('/api/claims/CL-9999/documents', { documents: ['RC'] })
    expect(unknown.status).toBe(404)
    expect(unknown.json.error.code).toBe('CLAIM_NOT_FOUND')

    const invalid = await post('/api/claims/PC-1/documents', { documents: ['NOT_A_DOC'] })
    expect(invalid.status).toBe(400)
    expect(invalid.json.error.code).toBe('INVALID_DOCUMENTS')
  })

  it('completion can reach R6 — the NCB advisory the filing never got to ask (PC-7 facts)', async () => {
    // Glass claim: at filing, missing documents win (R3 before R6). Once provided,
    // the full ladder runs and R6 fires: payout ₹3,300 < NCB at stake ₹3,825.
    const filed = await post('/api/claims', { ...pc7, documents_submitted: ['RC'] })
    expect(filed.status).toBe(201)
    expect(filed.json.status).toBe('DOCS_PENDING')
    expect(filed.json.flags).toEqual([])

    const done = await post('/api/claims/PC-7/documents', { documents: ['PHOTOS', 'REPAIR_ESTIMATE'] })
    expect(done.status).toBe(200)
    expect(done.json.status).toBe('CUSTOMER_CONFIRMATION_PENDING')
    expect(done.json.events[0].detail).toContain('R6')
    const advisory = done.json.notifications.filter((n: any) => n.template === 'NCB_ADVISORY')[0]
    expect(JSON.parse(advisory.payload)).toEqual({ payout_inr: 3300, ncb_at_stake_inr: 3825 })
  })
})
