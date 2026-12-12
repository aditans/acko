import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { db, setMeta } from './db.js'
import type { GaragesFile, PoliciesFile, SeedClaimsFile } from './types.js'

/**
 * Seeds the database to exactly the 2-student-kit data (backend/seed/*.json).
 * Used on first boot and by POST /api/admin/reset.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
const seedDir = path.join(here, '..', 'seed')

function readJson<T>(name: string): T {
  return JSON.parse(fs.readFileSync(path.join(seedDir, name), 'utf-8')) as T
}

export function seedDatabase(): void {
  const policiesFile = readJson<PoliciesFile>('policies.json')
  const garagesFile = readJson<GaragesFile>('garages.json')
  const claimsFile = readJson<SeedClaimsFile>('seed_claims.json')

  const run = db.transaction(() => {
    // Children first; foreign keys are ON.
    db.prepare('DELETE FROM notifications').run()
    db.prepare('DELETE FROM claim_events').run()
    db.prepare('DELETE FROM claim_flags').run()
    db.prepare('DELETE FROM claim_estimate_lines').run()
    db.prepare('DELETE FROM claim_document_files').run()
    db.prepare('DELETE FROM claim_documents').run()
    db.prepare('DELETE FROM garage_assessment_lines').run()
    db.prepare('DELETE FROM garage_assessments').run()
    db.prepare('DELETE FROM garage_reviews').run()
    db.prepare('DELETE FROM claim_estimate_offers').run()
    db.prepare('DELETE FROM claims').run()
    db.prepare('DELETE FROM garages').run()
    db.prepare('DELETE FROM policies').run()

    const insertPolicy = db.prepare(`
      INSERT INTO policies (policy_no, holder_first_name, city, make_model, reg_no,
                            first_registration_date, idv_inr, start_date, end_date,
                            zero_dep_addon, ncb_percent, base_od_premium_inr)
      VALUES (@policy_no, @holder_first_name, @city, @make_model, @reg_no,
              @first_registration_date, @idv_inr, @start_date, @end_date,
              @zero_dep_addon, @ncb_percent, @base_od_premium_inr)
    `)
    for (const p of policiesFile.policies) {
      insertPolicy.run({
        ...p,
        vehicle: undefined,
        make_model: p.vehicle.make_model,
        reg_no: p.vehicle.reg_no,
        first_registration_date: p.vehicle.first_registration_date,
        zero_dep_addon: p.zero_dep_addon ? 1 : 0,
      })
    }

    const insertGarage = db.prepare('INSERT INTO garages (garage_id, name, city, network) VALUES (?, ?, ?, ?)')
    for (const g of garagesFile.garages) {
      insertGarage.run(g.garage_id, g.name, g.city, g.network ? 1 : 0)
    }

    const insertClaim = db.prepare(`
      INSERT INTO claims (claim_id, policy_no, claim_type, incident_date, reported_at, garage_id,
                          description, driver_had_valid_licence, alcohol_involved, commercial_use, cause,
                          status, status_updated_at, reminders_sent, last_reminder_at, approved_amount_inr)
      VALUES (@claim_id, @policy_no, @claim_type, @incident_date, @reported_at, @garage_id,
              @description, @driver_had_valid_licence, @alcohol_involved, @commercial_use, @cause,
              @status, @status_updated_at, @reminders_sent, @last_reminder_at, @approved_amount_inr)
    `)
    const insertDoc = db.prepare('INSERT INTO claim_documents (claim_id, doc_type) VALUES (?, ?)')
    const insertLine = db.prepare('INSERT INTO claim_estimate_lines (claim_id, item, part_type, amount_inr) VALUES (?, ?, ?, ?)')

    for (const c of claimsFile.claims) {
      insertClaim.run({
        claim_id: c.claim_id,
        policy_no: c.policy_no,
        claim_type: c.claim_type,
        incident_date: c.incident_date,
        reported_at: c.reported_at,
        garage_id: c.garage_id,
        description: c.description,
        driver_had_valid_licence: c.declarations.driver_had_valid_licence ? 1 : 0,
        alcohol_involved: c.declarations.alcohol_involved ? 1 : 0,
        commercial_use: c.declarations.commercial_use ? 1 : 0,
        cause: c.declarations.cause,
        status: c.status,
        status_updated_at: c.status_updated_at,
        reminders_sent: c.reminders_sent,
        last_reminder_at: c.last_reminder_at,
        approved_amount_inr: c.approved_amount_inr ?? null,
      })
      for (const doc of c.documents_submitted) insertDoc.run(c.claim_id, doc)
      for (const line of c.estimate) insertLine.run(c.claim_id, line.item, line.part_type, line.amount_inr)
    }

    setMeta('today', policiesFile.today)
  })

  run()
}

/** Seed on first boot only (empty policies table). POST /api/admin/reset re-seeds explicitly. */
export function seedIfEmpty(): void {
  const row = db.prepare('SELECT COUNT(*) AS n FROM policies').get() as { n: number }
  if (row.n === 0) seedDatabase()
}
