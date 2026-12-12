import fs from 'node:fs'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import app from '../app.js'
import { db, dbPath } from '../db.js'
import type { SeedClaimsFile } from '../types.js'
import type http from 'node:http'

const here = path.dirname(fileURLToPath(import.meta.url))
const seed = JSON.parse(
  fs.readFileSync(path.join(here, '..', '..', 'seed', 'seed_claims.json'), 'utf-8'),
) as SeedClaimsFile

let server: http.Server
let base: string

beforeAll(() => {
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

function counts() {
  const one = (sql: string) => (db.prepare(sql).get() as { n: number }).n
  return {
    policies: one('SELECT COUNT(*) AS n FROM policies'),
    garages: one('SELECT COUNT(*) AS n FROM garages'),
    claims: one('SELECT COUNT(*) AS n FROM claims'),
    documents: one('SELECT COUNT(*) AS n FROM claim_documents'),
    lines: one('SELECT COUNT(*) AS n FROM claim_estimate_lines'),
    garageReviews: one('SELECT COUNT(*) AS n FROM garage_reviews'),
    garageAssessments: one('SELECT COUNT(*) AS n FROM garage_assessments'),
    garageAssessmentLines: one('SELECT COUNT(*) AS n FROM garage_assessment_lines'),
    events: one('SELECT COUNT(*) AS n FROM claim_events'),
    notifications: one('SELECT COUNT(*) AS n FROM notifications'),
  }
}

describe('database + reset', () => {
  it('resets to exactly the seed data', async () => {
    const res = await post('/api/admin/reset')
    expect(res.status).toBe(200)
    expect(res.json).toEqual({ ok: true })

    const expectedDocs = seed.claims.reduce((sum, c) => sum + c.documents_submitted.length, 0)
    const expectedLines = seed.claims.reduce((sum, c) => sum + c.estimate.length, 0)

    expect(counts()).toEqual({
      policies: 12,
      garages: 11,
      claims: 13,
      documents: expectedDocs,
      lines: expectedLines,
      garageReviews: 0,
      garageAssessments: 0,
      garageAssessmentLines: 0,
      events: 0,
      notifications: 0,
    })
  })

  it('is idempotent — a second reset produces the same state', async () => {
    await post('/api/admin/reset')
    const first = counts()
    await post('/api/admin/reset')
    expect(counts()).toEqual(first)
  })

  it('stores the kit "today"', async () => {
    await post('/api/admin/reset')
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get('today') as { value: string }
    expect(row.value).toBe('2026-12-12')
  })

  it('loads a theft seed claim with its documents and estimate lines', async () => {
    await post('/api/admin/reset')
    const claim = db.prepare('SELECT * FROM claims WHERE claim_id = ?').get('CL-0116') as any
    expect(claim).toMatchObject({
      claim_id: 'CL-0116',
      policy_no: 'MP-1006',
      claim_type: 'theft',
      status: 'SENIOR_REVIEW',
      garage_id: 'G-01',
    })
    const docs = db.prepare('SELECT doc_type FROM claim_documents WHERE claim_id = ? ORDER BY doc_type').all('CL-0116')
    expect(docs.map((d: any) => d.doc_type)).toEqual(['BOTH_KEYS', 'DRIVING_LICENCE', 'FIR', 'RC'])
    const line = db.prepare('SELECT * FROM claim_estimate_lines WHERE claim_id = ?').get('CL-0116') as any
    expect(line).toMatchObject({ item: 'Vehicle (theft)', part_type: 'total', amount_inr: 380000 })
  })

  it('keeps a boolean round-trip (zero_dep_addon)', async () => {
    await post('/api/admin/reset')
    const policiesFile = JSON.parse(
      fs.readFileSync(path.join(here, '..', '..', 'seed', 'policies.json'), 'utf-8'),
    ) as { policies: { zero_dep_addon: boolean }[] }
    const expected = policiesFile.policies.filter((p) => p.zero_dep_addon).length
    const withZeroDep = (db.prepare('SELECT COUNT(*) AS n FROM policies WHERE zero_dep_addon = 1').get() as { n: number }).n
    expect(withZeroDep).toBe(expected)
  })

  it('persists data across a database reopen', async () => {
    await post('/api/admin/reset')
    const { default: Database } = await import('better-sqlite3')
    const reopened = new Database(dbPath, { readonly: true })
    const row = reopened.prepare('SELECT COUNT(*) AS n FROM claims').get() as { n: number }
    reopened.close()
    expect(row.n).toBe(13)
  })
})
