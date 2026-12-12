import { db } from './db.js'
import type { NewClaim } from './types.js'
import { evaluateNewClaim, type EngineDecision, type EnginePolicy } from './engine/index.js'
import { REQUIRED_DOCS } from './engine/documents.js'
import { APPROVED_STATUSES, daysBetween, liveDuplicates } from './engine/flags.js'
import { evaluateSla } from './engine/sla.js'
import { filingNotifications } from './engine/notifications.js'
import { nowIst } from './util/time.js'

/** Claim data access. All writes go through here so events/notifications stay consistent. */

export type Actor = 'customer' | 'ops' | 'system' | 'agent'

export function addEvent(claimId: string, at: string, actor: Actor, type: string, detail = ''): void {
  db.prepare('INSERT INTO claim_events (claim_id, at, actor, type, detail) VALUES (?, ?, ?, ?, ?)').run(claimId, at, actor, type, detail)
}

export function addNotification(claimId: string, toRole: 'customer' | 'ops_lead', template: string, payload: Record<string, unknown>, at: string): void {
  db.prepare('INSERT INTO notifications (claim_id, to_role, template, payload, created_at) VALUES (?, ?, ?, ?, ?)').run(
    claimId,
    toRole,
    template,
    JSON.stringify(payload),
    at,
  )
}

export function claimExists(claimId: string): boolean {
  return !!db.prepare('SELECT 1 FROM claims WHERE claim_id = ?').get(claimId)
}

export function policyExists(policyNo: string): boolean {
  return !!db.prepare('SELECT 1 FROM policies WHERE policy_no = ?').get(policyNo)
}

export function garageExists(garageId: string): boolean {
  return !!db.prepare('SELECT 1 FROM garages WHERE garage_id = ?').get(garageId)
}

/** Inserts the claim with documents, estimate lines, flags, the FILED + TRIAGED events
 *  and the B4 outbox rows (ACK first, then whatever the outcome triggers). One transaction. */
export function createClaim(claim: NewClaim, decision: EngineDecision, at: string): void {
  const insert = db.transaction(() => {
    db.prepare(`
      INSERT INTO claims (claim_id, policy_no, claim_type, incident_date, reported_at, garage_id,
                          description, driver_had_valid_licence, alcohol_involved, commercial_use, cause,
                          status, status_updated_at, reminders_sent, last_reminder_at,
                          approved_amount_inr, estimated_payable_inr)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(
      claim.claim_id,
      claim.policy_no,
      claim.claim_type,
      claim.incident_date,
      claim.reported_at,
      claim.garage_id,
      claim.description,
      claim.declarations.driver_had_valid_licence ? 1 : 0,
      claim.declarations.alcohol_involved ? 1 : 0,
      claim.declarations.commercial_use ? 1 : 0,
      claim.declarations.cause,
      decision.status,
      at,
      // A fast-track approval carries the amount now (mirrors the seed convention on CL-0104/CL-0110).
      decision.status === 'FAST_TRACK_APPROVED' ? decision.estimatedPayableInr : null,
      decision.estimatedPayableInr,
    )
    const insertDoc = db.prepare('INSERT OR IGNORE INTO claim_documents (claim_id, doc_type) VALUES (?, ?)')
    for (const doc of claim.documents_submitted) insertDoc.run(claim.claim_id, doc)
    const insertLine = db.prepare('INSERT INTO claim_estimate_lines (claim_id, item, part_type, amount_inr) VALUES (?, ?, ?, ?)')
    for (const line of claim.estimate) insertLine.run(claim.claim_id, line.item, line.part_type, line.amount_inr)
    const insertFlag = db.prepare('INSERT OR IGNORE INTO claim_flags (claim_id, flag) VALUES (?, ?)')
    for (const flag of decision.flags) insertFlag.run(claim.claim_id, flag)

    addEvent(claim.claim_id, at, 'customer', 'FILED', `Claim filed (${claim.claim_type})`)
    addEvent(claim.claim_id, at, 'system', 'TRIAGED', decision.reason)
    addNotification(claim.claim_id, 'customer', 'ACK', { claim_id: claim.claim_id }, at)
    for (const n of decision.notifications) {
      addNotification(claim.claim_id, 'customer', n.template, n.payload, at)
    }
  })
  insert()
}

/** Next free CL- number after the highest existing one (seed ends at CL-0116 -> CL-0117). */
export function nextClaimId(): string {
  const rows = db.prepare('SELECT claim_id FROM claims').all() as { claim_id: string }[]
  let max = 100
  for (const row of rows) {
    const match = /^CL-(\d+)$/.exec(row.claim_id)
    if (match) max = Math.max(max, Number(match[1]))
  }
  return `CL-${String(max + 1).padStart(4, '0')}`
}

export type FileClaimResult =
  | { ok: false; code: 'POLICY_NOT_FOUND' | 'GARAGE_NOT_FOUND' | 'CLAIM_EXISTS'; message: string }
  | { ok: true; filed: NewClaim; decision: EngineDecision }

/** The one filing path in the product (decision #56): the judged POST /claims
 *  endpoint and the Level 3 agent's file_claim tool both call this, so nothing can
 *  ever be written except through the same validated, engine-driven, transactional
 *  route. Prior claims are read *before* the insert so the new claim never counts
 *  as its own duplicate and is not yet an "approved claim" for the M-5 zero-dep limit. */
export function fileNewClaim(claim: NewClaim): FileClaimResult {
  const policy = getPolicyForEngine(claim.policy_no)
  if (!policy) return { ok: false, code: 'POLICY_NOT_FOUND', message: `No policy ${claim.policy_no}` }
  const garage = getGarageForEngine(claim.garage_id)
  if (!garage) return { ok: false, code: 'GARAGE_NOT_FOUND', message: `No garage ${claim.garage_id}` }

  let claimId = claim.claim_id ?? nextClaimId()
  if (claimExists(claimId)) {
    if (claim.claim_id) return { ok: false, code: 'CLAIM_EXISTS', message: `Claim ${claimId} already exists` }
    // Generated collision (impossible unless seeds were replaced) — try the next number.
    do {
      claimId = nextClaimId()
    } while (claimExists(claimId))
  }

  const filed: NewClaim = { ...claim, claim_id: claimId, reported_at: claim.reported_at ?? nowIst() }
  const priorClaims = getPriorClaimsOnPolicy(filed.policy_no)
  const decision = evaluateNewClaim({ claim: filed, policy, garage, priorClaimsOnPolicy: priorClaims })
  createClaim(filed, decision, nowIst())
  return { ok: true, filed, decision }
}

/** The judged contract response shape for a filing — identical whether the claim
 *  arrived from the wizard, the judges' script, or the chat agent. */
export function filingResponse(claimId: string, decision: EngineDecision): {
  claim_id: string
  status: string
  flags: string[]
  estimated_payable_inr: number
  missing_documents: string[]
  notifications: string[]
} {
  return {
    claim_id: claimId,
    status: decision.status,
    flags: decision.flags,
    estimated_payable_inr: decision.estimatedPayableInr,
    missing_documents: decision.missingDocuments,
    notifications: ['ACK', ...decision.notifications.map((n) => n.template)],
  }
}

// ---------------------------------------------------------------------------
// Engine data access: every DB read the pure engine needs, gathered here.
// ---------------------------------------------------------------------------

export function getPolicyForEngine(policyNo: string): EnginePolicy | null {
  const row = db.prepare('SELECT * FROM policies WHERE policy_no = ?').get(policyNo) as any | undefined
  if (!row) return null
  return {
    policy_no: row.policy_no,
    first_registration_date: row.first_registration_date,
    idv_inr: row.idv_inr,
    start_date: row.start_date,
    end_date: row.end_date,
    zero_dep_addon: !!row.zero_dep_addon,
    ncb_percent: row.ncb_percent,
    base_od_premium_inr: row.base_od_premium_inr,
  }
}

export function getGarageForEngine(garageId: string): { network: boolean } | null {
  const row = db.prepare('SELECT network FROM garages WHERE garage_id = ?').get(garageId) as { network: number } | undefined
  return row ? { network: !!row.network } : null
}

/** Every other claim on this policy (any status) — feeds DUPLICATE_SUSPECTED and the M-5 count. */
export function getPriorClaimsOnPolicy(policyNo: string, excludeClaimId?: string): { claim_id: string; incident_date: string; status: string }[] {
  if (excludeClaimId) {
    return db
      .prepare('SELECT claim_id, incident_date, status FROM claims WHERE policy_no = ? AND claim_id != ?')
      .all(policyNo, excludeClaimId) as any[]
  }
  return db.prepare('SELECT claim_id, incident_date, status FROM claims WHERE policy_no = ?').all(policyNo) as any[]
}

export interface ClaimFilters {
  /** Single status or comma-separated group, e.g. "REJECTED,AUTO_CLOSED,WITHDRAWN". */
  status?: string
  policy_no?: string
  claim_type?: string
  flag?: string
  q?: string
  sort?: string
  order?: string
  limit?: number
}

const SORTABLE = {
  status_updated_at: 'c.status_updated_at',
  claim_id: 'c.claim_id',
  incident_date: 'c.incident_date',
  estimated_payable_inr: 'c.estimated_payable_inr',
} as const

function serializeClaimRow(row: any) {
  return {
    claim_id: row.claim_id,
    policy_no: row.policy_no,
    claim_type: row.claim_type,
    incident_date: row.incident_date,
    reported_at: row.reported_at,
    garage_id: row.garage_id,
    description: row.description,
    declarations: {
      driver_had_valid_licence: !!row.driver_had_valid_licence,
      alcohol_involved: !!row.alcohol_involved,
      commercial_use: !!row.commercial_use,
      cause: row.cause,
    },
    status: row.status,
    status_updated_at: row.status_updated_at,
    reminders_sent: row.reminders_sent,
    last_reminder_at: row.last_reminder_at,
    approved_amount_inr: row.approved_amount_inr,
    estimated_payable_inr: row.estimated_payable_inr,
    ncb_decision: row.ncb_decision,
  }
}

export function listClaims(filters: ClaimFilters): unknown[] {
  const where: string[] = []
  const params: unknown[] = []

  if (filters.status) {
    const statuses = filters.status.split(',').map((s) => s.trim()).filter(Boolean)
    if (statuses.length === 1) {
      where.push('c.status = ?')
      params.push(statuses[0])
    } else if (statuses.length > 1) {
      where.push(`c.status IN (${statuses.map(() => '?').join(', ')})`)
      params.push(...statuses)
    }
  }
  if (filters.policy_no) {
    where.push('c.policy_no = ?')
    params.push(filters.policy_no)
  }
  if (filters.claim_type) {
    where.push('c.claim_type = ?')
    params.push(filters.claim_type)
  }
  if (filters.flag) {
    where.push('EXISTS (SELECT 1 FROM claim_flags f WHERE f.claim_id = c.claim_id AND f.flag = ?)')
    params.push(filters.flag)
  }
  if (filters.q) {
    const like = `%${filters.q}%`
    where.push('(c.claim_id LIKE ? OR p.reg_no LIKE ? OR p.holder_first_name LIKE ? OR p.policy_no LIKE ?)')
    params.push(like, like, like, like)
  }

  const sortColumn = SORTABLE[(filters.sort ?? 'status_updated_at') as keyof typeof SORTABLE] ?? SORTABLE.status_updated_at
  const direction = filters.order === 'asc' ? 'ASC' : 'DESC'
  const limit = Math.min(Math.max(filters.limit ?? 200, 1), 500)

  const rows = db.prepare(`
    SELECT c.*, p.holder_first_name, p.reg_no, p.make_model, p.city AS policy_city,
           g.name AS garage_name, g.network AS garage_network,
           (SELECT GROUP_CONCAT(flag, ',') FROM claim_flags f WHERE f.claim_id = c.claim_id) AS flags_csv
    FROM claims c
    JOIN policies p ON p.policy_no = c.policy_no
    JOIN garages g ON g.garage_id = c.garage_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY ${sortColumn} ${direction}
    LIMIT ${limit}
  `).all(...params) as any[]

  return rows.map((row) => ({
    ...serializeClaimRow(row),
    holder_first_name: row.holder_first_name,
    reg_no: row.reg_no,
    make_model: row.make_model,
    policy_city: row.policy_city,
    garage_name: row.garage_name,
    garage_network: !!row.garage_network,
    flags: row.flags_csv ? (row.flags_csv as string).split(',') : [],
  }))
}

/** Queue-wide counts for the stat chips — always over the whole queue, never the filtered view. */
export function queueSummary(): { needs_action: number; docs_pending: number; closed: number; approved: number; total: number } {
  const rows = db.prepare('SELECT status, COUNT(*) AS n FROM claims GROUP BY status').all() as { status: string; n: number }[]
  const by: Record<string, number> = {}
  let total = 0
  for (const row of rows) {
    by[row.status] = row.n
    total += row.n
  }
  return {
    needs_action:
      (by.MANUAL_REVIEW ?? 0) + (by.SENIOR_REVIEW ?? 0) + (by.REJECT_RECOMMENDED ?? 0) + (by.CUSTOMER_CONFIRMATION_PENDING ?? 0),
    docs_pending: by.DOCS_PENDING ?? 0,
    closed: (by.AUTO_CLOSED ?? 0) + (by.REJECTED ?? 0) + (by.WITHDRAWN ?? 0),
    approved: (by.FAST_TRACK_APPROVED ?? 0) + (by.APPROVED ?? 0) + (by.SETTLED ?? 0),
    total,
  }
}

export function serializePolicy(row: any) {  return {
    policy_no: row.policy_no,
    holder_first_name: row.holder_first_name,
    city: row.city,
    vehicle: {
      make_model: row.make_model,
      reg_no: row.reg_no,
      first_registration_date: row.first_registration_date,
    },
    idv_inr: row.idv_inr,
    start_date: row.start_date,
    end_date: row.end_date,
    zero_dep_addon: !!row.zero_dep_addon,
    ncb_percent: row.ncb_percent,
    base_od_premium_inr: row.base_od_premium_inr,
  }
}

export function getClaimDetail(claimId: string): unknown | null {
  const row = db.prepare(`
    SELECT c.*, p.holder_first_name, p.reg_no, p.make_model, p.city AS policy_city,
           g.name AS garage_name, g.network AS garage_network, g.city AS garage_city
    FROM claims c
    JOIN policies p ON p.policy_no = c.policy_no
    JOIN garages g ON g.garage_id = c.garage_id
    WHERE c.claim_id = ?
  `).get(claimId) as any | undefined
  if (!row) return null

  const policy = db.prepare('SELECT * FROM policies WHERE policy_no = ?').get(row.policy_no) as any
  const documents = (db.prepare('SELECT doc_type FROM claim_documents WHERE claim_id = ? ORDER BY doc_type').all(claimId) as { doc_type: string }[]).map((d) => d.doc_type)
  const estimate = db.prepare('SELECT id, item, part_type, amount_inr FROM claim_estimate_lines WHERE claim_id = ? ORDER BY id').all(claimId)
  const flags = (db.prepare('SELECT flag FROM claim_flags WHERE claim_id = ? ORDER BY flag').all(claimId) as { flag: string }[]).map((f) => f.flag)
  const events = db.prepare('SELECT id, at, actor, type, detail FROM claim_events WHERE claim_id = ? ORDER BY id DESC').all(claimId)
  const notifications = db.prepare('SELECT id, to_role, template, payload, created_at FROM notifications WHERE claim_id = ? ORDER BY id DESC').all(claimId)
  // The latest TRIAGED event is the engine's current word on this claim (a re-triage supersedes it).
  const triaged = db
    .prepare("SELECT at, detail FROM claim_events WHERE claim_id = ? AND type = 'TRIAGED' ORDER BY id DESC LIMIT 1")
    .get(claimId) as { at: string; detail: string } | undefined

  return {
    ...serializeClaimRow(row),
    // Same display fields the queue returns (holder, vehicle) — the detail pages
    // render them in their headers; getClaimDetail's query already selected them.
    holder_first_name: row.holder_first_name,
    reg_no: row.reg_no,
    make_model: row.make_model,
    policy: policy ? serializePolicy(policy) : null,
    garage: { garage_id: row.garage_id, name: row.garage_name, city: row.garage_city, network: !!row.garage_network },
    documents,
    files: listClaimFiles(claimId),
    estimate,
    garage_review: getGarageReviewForClaim(claimId),
    estimate_offer: getLatestEstimateOffer(claimId),
    flags,
    events,
    notifications,
    engine_decision: triaged ? { reason: triaged.detail, at: triaged.at } : null,
  }
}

export type GarageReviewOutcome = 'ESTIMATE_PROVIDED' | 'NEEDS_MORE_INFO'
export type GaragePhotoAssessment = 'MATCHES_DAMAGE' | 'NEEDS_MORE_PHOTOS' | 'NO_PHOTOS'

export interface GarageAssessmentInput {
  outcome: GarageReviewOutcome
  photo_assessment: GaragePhotoAssessment
  note: string
  estimate: { item: string; part_type: string; amount_inr: number }[]
}

function getGarageReviewById(reviewId: number): unknown | null {
  const row = db.prepare(`
    SELECT gr.*, g.name AS garage_name, g.city AS garage_city
    FROM garage_reviews gr
    JOIN garages g ON g.garage_id = gr.garage_id
    WHERE gr.id = ?
  `).get(reviewId) as any | undefined
  if (!row) return null

  const assessments = db.prepare(`
    SELECT id, outcome, photo_assessment, note, submitted_at
    FROM garage_assessments
    WHERE review_id = ?
    ORDER BY id DESC
  `).all(reviewId) as any[]

  return {
    id: row.id,
    claim_id: row.claim_id,
    garage_id: row.garage_id,
    garage_name: row.garage_name,
    garage_city: row.garage_city,
    status: row.status,
    sent_at: row.sent_at,
    updated_at: row.updated_at,
    assessments: assessments.map((assessment) => ({
      ...assessment,
      estimate: db.prepare(`
        SELECT item, part_type, amount_inr
        FROM garage_assessment_lines
        WHERE assessment_id = ?
        ORDER BY id
      `).all(assessment.id),
    })),
  }
}

export function getGarageReviewForClaim(claimId: string): unknown | null {
  const row = db.prepare('SELECT id FROM garage_reviews WHERE claim_id = ?').get(claimId) as { id: number } | undefined
  return row ? getGarageReviewById(row.id) : null
}

export type DispatchGarageReviewResult =
  | { ok: false; code: 'CLAIM_NOT_FOUND' | 'REVIEW_ALREADY_SUBMITTED'; message: string }
  | { ok: true; review: unknown }

/** Ops sends a claim to the garage already selected on the customer filing.
 *  Customer photos are optional: when the vehicle is at the workshop, the
 *  garage photographs it itself (addGaragePhotos). */
export function dispatchGarageReview(claimId: string, at: string): DispatchGarageReviewResult {
  const claim = db.prepare('SELECT claim_id, garage_id FROM claims WHERE claim_id = ?').get(claimId) as
    | { claim_id: string; garage_id: string }
    | undefined
  if (!claim) return { ok: false, code: 'CLAIM_NOT_FOUND', message: `No claim ${claimId}` }

  const photoCount = db
    .prepare("SELECT COUNT(*) AS n FROM claim_document_files WHERE claim_id = ? AND doc_type = 'PHOTOS' AND status IN ('PENDING','CONFIRMED')")
    .get(claimId) as { n: number }

  const existing = db.prepare('SELECT id, status FROM garage_reviews WHERE claim_id = ?').get(claimId) as
    | { id: number; status: string }
    | undefined
  if (existing?.status === 'PENDING') return { ok: true, review: getGarageReviewById(existing.id) }
  if (existing?.status === 'ESTIMATE_SUBMITTED') {
    return { ok: false, code: 'REVIEW_ALREADY_SUBMITTED', message: 'The garage has already submitted an assessment for this claim.' }
  }

  let reviewId: number
  if (existing) {
    db.prepare("UPDATE garage_reviews SET status = 'PENDING', sent_at = ?, updated_at = ? WHERE id = ?").run(at, at, existing.id)
    reviewId = existing.id
  } else {
    const result = db.prepare(`
      INSERT INTO garage_reviews (claim_id, garage_id, status, sent_at, updated_at)
      VALUES (?, ?, 'PENDING', ?, ?)
    `).run(claimId, claim.garage_id, at, at)
    reviewId = Number(result.lastInsertRowid)
  }
  addEvent(
    claimId,
    at,
    'ops',
    'GARAGE_REVIEW_REQUESTED',
    photoCount.n > 0
      ? 'Sent to the garage for an independent repair assessment (customer photos included)'
      : 'Sent to the garage for an independent repair assessment (no customer photos — the garage photographs the vehicle)',
  )
  return { ok: true, review: getGarageReviewById(reviewId) }
}

export function listGarageReviewInbox(garageId: string): unknown[] {
  const rows = db.prepare(`
    SELECT id, claim_id FROM garage_reviews
    WHERE garage_id = ?
    ORDER BY CASE status WHEN 'PENDING' THEN 0 WHEN 'MORE_INFO_REQUESTED' THEN 1 ELSE 2 END, updated_at DESC
  `).all(garageId) as { id: number; claim_id: string }[]

  return rows.map((row) => ({
    review: getGarageReviewById(row.id),
    claim: getClaimDetail(row.claim_id),
  }))
}

export type GarageReviewAccessResult =
  | { ok: false; code: 'REVIEW_NOT_FOUND' | 'GARAGE_MISMATCH'; message: string }
  | { ok: true; review: unknown; claim: unknown }

export function getGarageReviewForGarage(reviewId: number, garageId: string): GarageReviewAccessResult {
  const review = getGarageReviewById(reviewId) as { id: number; claim_id: string; garage_id: string } | null
  if (!review) return { ok: false, code: 'REVIEW_NOT_FOUND', message: `No garage review ${reviewId}` }
  if (review.garage_id !== garageId) return { ok: false, code: 'GARAGE_MISMATCH', message: 'This review is assigned to another garage.' }
  return { ok: true, review, claim: getClaimDetail(review.claim_id) }
}

export type AddGaragePhotosResult =
  | { ok: false; code: 'REVIEW_NOT_FOUND' | 'GARAGE_MISMATCH' | 'REVIEW_NOT_PENDING' | 'NO_FILES'; message: string }
  | { ok: true; review: unknown; claim: unknown }

/** The workshop photographs the vehicle itself (it is physically at the garage).
 *  The photos join the claim as PHOTOS files marked uploaded_by 'garage' and start
 *  PENDING like any upload — ops still confirms them before they count. */
export function addGaragePhotos(reviewId: number, garageId: string, files: UploadedFileInput[], at: string): AddGaragePhotosResult {
  const review = db.prepare('SELECT id, claim_id, garage_id, status FROM garage_reviews WHERE id = ?').get(reviewId) as
    | { id: number; claim_id: string; garage_id: string; status: string }
    | undefined
  if (!review) return { ok: false, code: 'REVIEW_NOT_FOUND', message: `No garage review ${reviewId}` }
  if (review.garage_id !== garageId) return { ok: false, code: 'GARAGE_MISMATCH', message: 'This review is assigned to another garage.' }
  if (review.status === 'ESTIMATE_SUBMITTED') {
    return { ok: false, code: 'REVIEW_NOT_PENDING', message: 'The assessment is already submitted — photos can no longer be added.' }
  }
  if (!files.length) return { ok: false, code: 'NO_FILES', message: 'Attach at least one photo' }

  const insert = db.transaction(() => {
    const stmt = db.prepare(`INSERT INTO claim_document_files (claim_id, doc_type, file_name, mime_type, size_bytes, data, uploaded_at, uploaded_by)
                             VALUES (?, 'PHOTOS', ?, ?, ?, ?, ?, 'garage')`)
    for (const f of files) stmt.run(review.claim_id, f.file_name, f.mime_type, f.data.length, f.data, at)
    const garage = db.prepare('SELECT name FROM garages WHERE garage_id = ?').get(garageId) as { name: string } | undefined
    addEvent(
      review.claim_id,
      at,
      'system',
      'GARAGE_PHOTOS_UPLOADED',
      `${garage?.name ?? garageId} photographed the vehicle: ${files.map((f) => f.file_name).join(', ')}`,
    )
  })
  insert()
  return { ok: true, review: getGarageReviewById(reviewId), claim: getClaimDetail(review.claim_id) }
}

export type SubmitGarageAssessmentResult =
  | { ok: false; code: 'REVIEW_NOT_FOUND' | 'GARAGE_MISMATCH' | 'REVIEW_NOT_PENDING'; message: string }
  | { ok: true; review: unknown; claim: unknown }

/** Appends a garage assessment version; it never edits the insurer claim or customer estimate. */
export function submitGarageAssessment(
  reviewId: number,
  garageId: string,
  input: GarageAssessmentInput,
  at: string,
): SubmitGarageAssessmentResult {
  const review = db.prepare('SELECT id, claim_id, garage_id, status FROM garage_reviews WHERE id = ?').get(reviewId) as
    | { id: number; claim_id: string; garage_id: string; status: string }
    | undefined
  if (!review) return { ok: false, code: 'REVIEW_NOT_FOUND', message: `No garage review ${reviewId}` }
  if (review.garage_id !== garageId) return { ok: false, code: 'GARAGE_MISMATCH', message: 'This review is assigned to another garage.' }
  if (review.status !== 'PENDING' && review.status !== 'MORE_INFO_REQUESTED') {
    return { ok: false, code: 'REVIEW_NOT_PENDING', message: 'This garage review is not awaiting an assessment.' }
  }

  const write = db.transaction(() => {
    const assessment = db.prepare(`
      INSERT INTO garage_assessments (review_id, outcome, photo_assessment, note, submitted_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(reviewId, input.outcome, input.photo_assessment, input.note, at)
    const assessmentId = Number(assessment.lastInsertRowid)
    const insertLine = db.prepare(`
      INSERT INTO garage_assessment_lines (assessment_id, item, part_type, amount_inr)
      VALUES (?, ?, ?, ?)
    `)
    for (const line of input.estimate) insertLine.run(assessmentId, line.item, line.part_type, line.amount_inr)
    const status = input.outcome === 'ESTIMATE_PROVIDED' ? 'ESTIMATE_SUBMITTED' : 'MORE_INFO_REQUESTED'
    db.prepare('UPDATE garage_reviews SET status = ?, updated_at = ? WHERE id = ?').run(status, at, reviewId)

    const garageName = db.prepare('SELECT name FROM garages WHERE garage_id = ?').get(review.garage_id) as { name: string } | undefined
    if (input.outcome === 'ESTIMATE_PROVIDED') {
      const total = input.estimate.reduce((sum, line) => sum + line.amount_inr, 0)
      addEvent(review.claim_id, at, 'system', 'GARAGE_ASSESSMENT', `${garageName?.name ?? review.garage_id} provided a repair assessment totalling ₹${total.toLocaleString('en-IN')}: ${input.note}`)
    } else {
      addEvent(review.claim_id, at, 'system', 'GARAGE_ASSESSMENT', `${garageName?.name ?? review.garage_id} needs more information: ${input.note}`)
      addNotification(review.claim_id, 'ops_lead', 'GARAGE_MORE_INFO', { claim_id: review.claim_id, note: input.note }, at)
    }
  })
  write()

  const updatedReview = getGarageReviewById(reviewId)
  return { ok: true, review: updatedReview, claim: getClaimDetail(review.claim_id) }
}

// ---------------------------------------------------------------------------
// Updated-estimate offer: the garage's assessed estimate, recalculated and sent
// to the customer, who chooses to go ahead or fall back to what they filed.
// ---------------------------------------------------------------------------

export interface EstimateOffer {
  id: number
  claim_id: string
  assessment_id: number | null
  lines: { item: string; part_type: string; amount_inr: number }[]
  customer_total_inr: number
  proposed_total_inr: number
  proposed_payable_inr: number
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED'
  created_at: string
  decided_at: string | null
}

function serializeEstimateOffer(row: any): EstimateOffer {
  return {
    id: row.id,
    claim_id: row.claim_id,
    assessment_id: row.assessment_id,
    lines: JSON.parse(row.lines_json) as EstimateOffer['lines'],
    customer_total_inr: row.customer_total_inr,
    proposed_total_inr: row.proposed_total_inr,
    proposed_payable_inr: row.proposed_payable_inr,
    status: row.status,
    created_at: row.created_at,
    decided_at: row.decided_at,
  }
}

/** The claim's newest estimate offer (pending or already decided). */
export function getLatestEstimateOffer(claimId: string): EstimateOffer | null {
  const row = db
    .prepare('SELECT * FROM claim_estimate_offers WHERE claim_id = ? ORDER BY id DESC LIMIT 1')
    .get(claimId) as any | undefined
  return row ? serializeEstimateOffer(row) : null
}

export type CreateOfferResult =
  | { ok: false; code: 'CLAIM_NOT_FOUND' | 'ASSESSMENT_NOT_FOUND' | 'NO_GARAGE_ESTIMATE' | 'OFFER_PENDING'; message: string }
  | { ok: true; offer: EstimateOffer; detail: unknown }

/** Ops turns a garage assessment into a customer-facing offer: the garage's lines
 *  become the proposed repair estimate and the payable amount is recalculated by
 *  the engine on the same facts. Nothing about the claim changes until the
 *  customer decides. */
export function createEstimateOffer(claimId: string, assessmentId: number, at: string): CreateOfferResult {
  const claim = db.prepare('SELECT claim_id, policy_no FROM claims WHERE claim_id = ?').get(claimId) as
    | { claim_id: string; policy_no: string }
    | undefined
  if (!claim) return { ok: false, code: 'CLAIM_NOT_FOUND', message: `No claim ${claimId}` }

  const assessment = db.prepare(`
    SELECT ga.id, ga.outcome, gr.claim_id
    FROM garage_assessments ga
    JOIN garage_reviews gr ON gr.id = ga.review_id
    WHERE ga.id = ?
  `).get(assessmentId) as { id: number; outcome: string; claim_id: string } | undefined
  if (!assessment || assessment.claim_id !== claimId) {
    return { ok: false, code: 'ASSESSMENT_NOT_FOUND', message: `No garage assessment #${assessmentId} on claim ${claimId}` }
  }
  if (assessment.outcome !== 'ESTIMATE_PROVIDED') {
    return { ok: false, code: 'NO_GARAGE_ESTIMATE', message: 'That assessment asked for more information and carries no estimate to offer.' }
  }

  const pending = db
    .prepare("SELECT 1 FROM claim_estimate_offers WHERE claim_id = ? AND status = 'PENDING'")
    .get(claimId)
  if (pending) {
    return { ok: false, code: 'OFFER_PENDING', message: 'An updated estimate is already waiting for the customer’s decision.' }
  }

  const garageLines = db
    .prepare('SELECT item, part_type, amount_inr FROM garage_assessment_lines WHERE assessment_id = ? ORDER BY id')
    .all(assessmentId) as EstimateOffer['lines']
  if (garageLines.length === 0) {
    return { ok: false, code: 'NO_GARAGE_ESTIMATE', message: 'That assessment carries no estimate lines.' }
  }

  // The recalculated payout: same facts, the garage's lines instead of the filed ones.
  const policy = getPolicyForEngine(claim.policy_no)
  const claimRow = db
    .prepare(`
      SELECT c.claim_type, c.incident_date, c.reported_at,
             c.driver_had_valid_licence, c.alcohol_involved, c.commercial_use, c.cause
      FROM claims c WHERE c.claim_id = ?
    `)
    .get(claimId) as any
  const garage = db
    .prepare('SELECT network FROM garages g JOIN claims c ON c.garage_id = g.garage_id WHERE c.claim_id = ?')
    .get(claimId) as { network: number } | undefined
  if (!policy || !claimRow || !garage) return { ok: false, code: 'CLAIM_NOT_FOUND', message: `No claim ${claimId}` }

  const redecision = evaluateNewClaim({
    claim: {
      claim_type: claimRow.claim_type,
      incident_date: claimRow.incident_date,
      reported_at: claimRow.reported_at,
      declarations: {
        driver_had_valid_licence: !!claimRow.driver_had_valid_licence,
        alcohol_involved: !!claimRow.alcohol_involved,
        commercial_use: !!claimRow.commercial_use,
        cause: claimRow.cause,
      },
      documents_submitted: (db.prepare('SELECT doc_type FROM claim_documents WHERE claim_id = ?').all(claimId) as { doc_type: string }[]).map((d) => d.doc_type),
      estimate: garageLines,
    },
    policy,
    garage: { network: !!garage.network },
    priorClaimsOnPolicy: getPriorClaimsOnPolicy(claim.policy_no, claimId),
    skipR6: true,
  })

  const customerTotal = (db.prepare('SELECT COALESCE(SUM(amount_inr), 0) AS total FROM claim_estimate_lines WHERE claim_id = ?').get(claimId) as { total: number }).total
  const proposedTotal = garageLines.reduce((sum, line) => sum + line.amount_inr, 0)

  const insert = db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO claim_estimate_offers (claim_id, assessment_id, lines_json, customer_total_inr, proposed_total_inr, proposed_payable_inr, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(claimId, assessmentId, JSON.stringify(garageLines), customerTotal, proposedTotal, redecision.estimatedPayableInr, at)
    const offerId = Number(result.lastInsertRowid)
    addEvent(claimId, at, 'ops', 'ESTIMATE_OFFER_SENT', `Updated repair estimate (₹${proposedTotal.toLocaleString('en-IN')} vs customer's ₹${customerTotal.toLocaleString('en-IN')}) sent to the customer for a decision`)
    addNotification(claimId, 'customer', 'ESTIMATE_UPDATE_PROPOSED', { claim_id: claimId, proposed_total_inr: proposedTotal, customer_total_inr: customerTotal }, at)
    return offerId
  })
  const offerId = insert()

  const offer = serializeEstimateOffer(db.prepare('SELECT * FROM claim_estimate_offers WHERE id = ?').get(offerId))
  return { ok: true, offer, detail: getClaimDetail(claimId) }
}

export type DecideOfferResult =
  | { ok: false; code: 'CLAIM_NOT_FOUND' | 'NO_PENDING_OFFER'; message: string }
  | { ok: true; offer: EstimateOffer; detail: unknown }

/** The customer's call on the updated estimate. Going ahead replaces the claim's
 *  repair estimate with the offered lines and moves the payable amount; falling
 *  back leaves the filed estimate exactly as it was. Either way the choice is
 *  audited and the offer is closed. */
export function decideEstimateOffer(claimId: string, decision: 'ACCEPTED' | 'DECLINED', at: string): DecideOfferResult {
  const claim = db.prepare('SELECT claim_id FROM claims WHERE claim_id = ?').get(claimId) as { claim_id: string } | undefined
  if (!claim) return { ok: false, code: 'CLAIM_NOT_FOUND', message: `No claim ${claimId}` }

  const offer = db
    .prepare("SELECT * FROM claim_estimate_offers WHERE claim_id = ? AND status = 'PENDING' ORDER BY id DESC LIMIT 1")
    .get(claimId) as any | undefined
  if (!offer) return { ok: false, code: 'NO_PENDING_OFFER', message: 'There is no updated estimate waiting for a decision.' }

  const apply = db.transaction(() => {
    if (decision === 'ACCEPTED') {
      const lines = JSON.parse(offer.lines_json) as EstimateOffer['lines']
      db.prepare('DELETE FROM claim_estimate_lines WHERE claim_id = ?').run(claimId)
      const insertLine = db.prepare('INSERT INTO claim_estimate_lines (claim_id, item, part_type, amount_inr) VALUES (?, ?, ?, ?)')
      for (const line of lines) insertLine.run(claimId, line.item, line.part_type, line.amount_inr)
      db.prepare('UPDATE claims SET estimated_payable_inr = ? WHERE claim_id = ?').run(offer.proposed_payable_inr, claimId)
      db.prepare("UPDATE claim_estimate_offers SET status = 'ACCEPTED', decided_at = ? WHERE id = ?").run(at, offer.id)
      addEvent(claimId, at, 'customer', 'ESTIMATE_DECIDED', `Customer accepted the updated repair estimate (₹${offer.proposed_total_inr.toLocaleString('en-IN')})`)
      addNotification(claimId, 'customer', 'ESTIMATE_UPDATED', { claim_id: claimId, proposed_total_inr: offer.proposed_total_inr }, at)
    } else {
      db.prepare("UPDATE claim_estimate_offers SET status = 'DECLINED', decided_at = ? WHERE id = ?").run(at, offer.id)
      addEvent(claimId, at, 'customer', 'ESTIMATE_DECIDED', 'Customer kept the original repair estimate')
    }
  })
  apply()

  const updated = serializeEstimateOffer(db.prepare('SELECT * FROM claim_estimate_offers WHERE id = ?').get(offer.id))
  return { ok: true, offer: updated, detail: getClaimDetail(claimId) }
}

// ---------------------------------------------------------------------------
// The B4 outbox, desk-wide: the feed the automation console renders.
// ---------------------------------------------------------------------------

/** Every notification in the outbox, newest first, joined with the holder name
 *  and the claim's current status for display. Read-only; LIMIT 200 is plenty
 *  for a demo book (13 seed claims + whatever gets filed). */
export function getNotificationFeed(): {
  id: number
  claim_id: string
  to_role: string
  template: string
  payload: string
  created_at: string
  holder_first_name: string
  claim_status: string
}[] {
  return db.prepare(`
    SELECT n.id, n.claim_id, n.to_role, n.template, n.payload, n.created_at,
           p.holder_first_name, c.status AS claim_status
    FROM notifications n
    JOIN claims c ON c.claim_id = n.claim_id
    JOIN policies p ON p.policy_no = c.policy_no
    ORDER BY n.id DESC
    LIMIT 200
  `).all() as never
}

export interface StatusChangeResult {
  changed: boolean
  detail: unknown
}

/** Ops status change: audited, updates status_updated_at, and unlocks the customer notification on a confirmed rejection. */
export function changeStatus(claimId: string, newStatus: string, note: string | undefined, at: string): StatusChangeResult | null {
  const current = db.prepare('SELECT status FROM claims WHERE claim_id = ?').get(claimId) as { status: string } | undefined
  if (!current) return null

  if (current.status !== newStatus) {
    db.prepare('UPDATE claims SET status = ?, status_updated_at = ? WHERE claim_id = ?').run(newStatus, at, claimId)
    const detail = note ? `${current.status} -> ${newStatus} — ${note}` : `${current.status} -> ${newStatus}`
    addEvent(claimId, at, 'ops', 'STATUS_CHANGED', detail)
    // A rejection told to the customer only ever happens here: a human confirmed it.
    // When this claim duplicates an approved sibling, the message carries the why (decision #55).
    if (newStatus === 'REJECTED') {
      const duplicateOf = approvedDuplicateOf(claimId)
      addNotification(
        claimId,
        'customer',
        'REJECTED',
        duplicateOf ? { claim_id: claimId, duplicate_of: duplicateOf } : { claim_id: claimId },
        at,
      )
    }
    // Duplicate resolution (decision #55): a human approving one claim prepares the
    // rejection of its live siblings — the customer is told only after a human confirms.
    if (APPROVED_STATUSES.has(newStatus)) prepareDuplicateRejections(claimId, at)
  } else if (note) {
    addEvent(claimId, at, 'ops', 'NOTE_ADDED', note)
  }

  return { changed: current.status !== newStatus, detail: getClaimDetail(claimId) }
}

export function addNote(claimId: string, note: string, at: string): unknown | null {
  const claim = db.prepare('SELECT 1 FROM claims WHERE claim_id = ?').get(claimId)
  if (!claim) return null
  addEvent(claimId, at, 'ops', 'NOTE_ADDED', note)
  return getClaimDetail(claimId)
}

// ---------------------------------------------------------------------------
// Duplicate resolution (decision #55): approve one claim, and its live siblings
// on the same policy with an incident within 3 days get their rejection
// *prepared* — REJECT_RECOMMENDED with a D1 engine line, the DUPLICATE_SUSPECTED
// flag and an ops-lead notification. The rejection itself still takes a human:
// two incidents can genuinely be 3 days apart, photos here are document types
// rather than comparable images, and B4's rule is that no customer is told
// about a rejection until a human confirms it. Engine invariants make
// changeStatus the only path to an approval with a live sibling: R5 parks
// every claim the flag points at, so neither filing nor re-triage can ever
// get there first.
// ---------------------------------------------------------------------------

/** Siblings whose rejection a human approval can prepare automatically. */
const DUPLICATE_RESOLUTION_STATUSES = new Set(['DOCS_PENDING', 'MANUAL_REVIEW', 'SENIOR_REVIEW', 'CUSTOMER_CONFIRMATION_PENDING'])

/** Called when a claim moves to APPROVED / FAST_TRACK_APPROVED / SETTLED: every live
 *  sibling within 3 days (the exact DUPLICATE_SUSPECTED predicate) moves to
 *  REJECT_RECOMMENDED with the approved claim named in the D1 engine line, and the
 *  ops lead is notified. Returns the prepared claim ids. */
export function prepareDuplicateRejections(approvedClaimId: string, at: string): string[] {
  const approved = db.prepare('SELECT policy_no, incident_date FROM claims WHERE claim_id = ?').get(approvedClaimId) as
    | { policy_no: string; incident_date: string }
    | undefined
  if (!approved) return []

  const siblings = liveDuplicates(getPriorClaimsOnPolicy(approved.policy_no, approvedClaimId), approved.incident_date).filter(
    (s) => DUPLICATE_RESOLUTION_STATUSES.has(s.status),
  )
  if (siblings.length === 0) return []

  const apply = db.transaction(() => {
    for (const s of siblings) {
      db.prepare('UPDATE claims SET status = ?, status_updated_at = ? WHERE claim_id = ?').run('REJECT_RECOMMENDED', at, s.claim_id)
      db.prepare('INSERT OR IGNORE INTO claim_flags (claim_id, flag) VALUES (?, ?)').run(s.claim_id, 'DUPLICATE_SUSPECTED')
      addEvent(
        s.claim_id,
        at,
        'system',
        'TRIAGED',
        `D1: duplicate of approved claim ${approvedClaimId} (same policy, incident within 3 days) → rejection recommended — human confirms`,
      )
      addNotification(s.claim_id, 'ops_lead', 'DUPLICATE_RESOLUTION', { claim_id: s.claim_id, duplicate_of: approvedClaimId }, at)
    }
  })
  apply()
  return siblings.map((s) => s.claim_id)
}

/** The approved sibling this claim duplicates, if any — gives the customer's
 *  rejection-confirmed message its "why" (decision #55). */
function approvedDuplicateOf(claimId: string): string | null {
  const claim = db.prepare('SELECT policy_no, incident_date FROM claims WHERE claim_id = ?').get(claimId) as
    | { policy_no: string; incident_date: string }
    | undefined
  if (!claim) return null
  const sibling = getPriorClaimsOnPolicy(claim.policy_no, claimId).find(
    (c) => APPROVED_STATUSES.has(c.status) && Math.abs(daysBetween(c.incident_date, claim.incident_date)) <= 3,
  )
  return sibling?.claim_id ?? null
}

// ---------------------------------------------------------------------------
// B5: the SLA job. Decisions come from the pure engine; writes happen here.
// ---------------------------------------------------------------------------

/** Runs S1/S2/S3 over every DOCS_PENDING / MANUAL_REVIEW / SENIOR_REVIEW claim against `now`. */
export function runSla(now: string): { claim_id: string; action: string }[] {
  const rows = db
    .prepare(`
      SELECT claim_id, status, status_updated_at, reminders_sent, last_reminder_at
      FROM claims
      WHERE status IN ('DOCS_PENDING', 'MANUAL_REVIEW', 'SENIOR_REVIEW')
      ORDER BY claim_id
    `)
    .all() as any[]

  const actions: { claim_id: string; action: string }[] = []
  for (const row of rows) {
    const outcome = evaluateSla(
      {
        claim_id: row.claim_id,
        status: row.status,
        status_updated_at: row.status_updated_at,
        reminders_sent: row.reminders_sent,
        last_reminder_at: row.last_reminder_at,
      },
      now,
    )
    if (!outcome) continue

    const apply = db.transaction(() => {
      if (outcome.action === 'REMINDER_SENT') {
        // S1: a reminder is not a status change — status_updated_at stays untouched (decision #19).
        db.prepare('UPDATE claims SET reminders_sent = reminders_sent + 1, last_reminder_at = ? WHERE claim_id = ?').run(now, row.claim_id)
        addNotification(row.claim_id, 'customer', 'REMINDER', { claim_id: row.claim_id, reminders_sent: row.reminders_sent + 1 }, now)
      } else if (outcome.action === 'AUTO_CLOSED') {
        db.prepare("UPDATE claims SET status = 'AUTO_CLOSED', status_updated_at = ? WHERE claim_id = ?").run(now, row.claim_id)
        addNotification(row.claim_id, 'customer', 'AUTO_CLOSED', { claim_id: row.claim_id }, now)
      } else if (outcome.action === 'SLA_BREACH') {
        // Fires on every run while the condition holds (decision #20); idempotence comes from humans acting.
        addNotification(row.claim_id, 'ops_lead', 'SLA_BREACH', { claim_id: row.claim_id, status: row.status }, now)
      }
      addEvent(row.claim_id, now, 'system', outcome.action, outcome.detail)
    })
    apply()
    actions.push({ claim_id: outcome.claim_id, action: outcome.action })
  }

  return actions
}

// ---------------------------------------------------------------------------
// R6 follow-through (PO-confirmed): the customer's Continue / Decline call.
// ---------------------------------------------------------------------------

export type NcbDecisionResult =
  | { ok: true; detail: unknown }
  | { ok: false; code: 'CLAIM_NOT_FOUND' | 'NCB_NOT_PENDING' | 'NCB_ALREADY_DECIDED' }

/** Records the customer's NCB decision. Continue re-runs triage with R6 skipped;
 *  Decline withdraws the claim (decision #7). */
export function applyNcbDecision(claimId: string, decision: 'CONTINUE' | 'DECLINED', at: string): NcbDecisionResult {
  const row = db.prepare('SELECT claim_id, policy_no, status, ncb_decision FROM claims WHERE claim_id = ?').get(claimId) as
    | { claim_id: string; policy_no: string; status: string; ncb_decision: string | null }
    | undefined
  if (!row) return { ok: false, code: 'CLAIM_NOT_FOUND' }
  // The most precise error wins: an already-answered advisory is reported as such,
  // even though the claim has also moved on from CUSTOMER_CONFIRMATION_PENDING.
  if (row.ncb_decision) return { ok: false, code: 'NCB_ALREADY_DECIDED' }
  if (row.status !== 'CUSTOMER_CONFIRMATION_PENDING') return { ok: false, code: 'NCB_NOT_PENDING' }

  if (decision === 'DECLINED') {
    const apply = db.transaction(() => {
      db.prepare("UPDATE claims SET ncb_decision = 'DECLINED', ncb_decision_at = ?, status = 'WITHDRAWN', status_updated_at = ? WHERE claim_id = ?").run(at, at, claimId)
      addEvent(claimId, at, 'customer', 'NCB_DECISION', 'Customer declined the advisory — claim withdrawn to protect the No-Claim Bonus')
    })
    apply()
    return { ok: true, detail: getClaimDetail(claimId) }
  }

  // CONTINUE: re-run the engine on the same facts with R6 treated as acknowledged.
  const policy = getPolicyForEngine(row.policy_no)
  const claim = db
    .prepare(`
      SELECT c.claim_type, c.incident_date, c.reported_at, c.description,
             c.driver_had_valid_licence, c.alcohol_involved, c.commercial_use, c.cause
      FROM claims c WHERE c.claim_id = ?
    `)
    .get(claimId) as any
  const garage = db.prepare('SELECT network FROM garages g JOIN claims c ON c.garage_id = g.garage_id WHERE c.claim_id = ?').get(claimId) as
    | { network: number }
    | undefined
  if (!policy || !claim || !garage) return { ok: false, code: 'CLAIM_NOT_FOUND' }

  const redecision = evaluateNewClaim({
    claim: {
      claim_type: claim.claim_type,
      incident_date: claim.incident_date,
      reported_at: claim.reported_at,
      declarations: {
        driver_had_valid_licence: !!claim.driver_had_valid_licence,
        alcohol_involved: !!claim.alcohol_involved,
        commercial_use: !!claim.commercial_use,
        cause: claim.cause,
      },
      documents_submitted: (db.prepare('SELECT doc_type FROM claim_documents WHERE claim_id = ?').all(claimId) as { doc_type: string }[]).map((d) => d.doc_type),
      estimate: db.prepare('SELECT item, part_type, amount_inr FROM claim_estimate_lines WHERE claim_id = ? ORDER BY id').all(claimId) as any[],
    },
    policy,
    garage: { network: !!garage.network },
    priorClaimsOnPolicy: getPriorClaimsOnPolicy(row.policy_no, claimId),
    skipR6: true,
  })

  const apply = db.transaction(() => {
    db.prepare(`
      UPDATE claims
      SET ncb_decision = 'CONTINUE', ncb_decision_at = ?, status = ?, status_updated_at = ?,
          estimated_payable_inr = ?, approved_amount_inr = ?
      WHERE claim_id = ?
    `).run(
      at,
      redecision.status,
      at,
      redecision.estimatedPayableInr,
      redecision.status === 'FAST_TRACK_APPROVED' ? redecision.estimatedPayableInr : null,
      claimId,
    )
    addEvent(claimId, at, 'customer', 'NCB_DECISION', 'Customer chose to continue despite the NCB advisory')
    addEvent(claimId, at, 'system', 'TRIAGED', `${redecision.reason} (R6 advisory acknowledged)`)
    for (const n of filingNotifications(redecision.status, {
      missingDocuments: redecision.missingDocuments,
      estimatedPayableInr: redecision.estimatedPayableInr,
      ncbAtStakeInr: redecision.ncbAtStakeInr,
    })) {
      addNotification(claimId, 'customer', n.template, n.payload, at)
    }
  })
  apply()
  return { ok: true, detail: getClaimDetail(claimId) }
}

// ---------------------------------------------------------------------------
// R3 follow-through: the customer provides missing documents.
// ---------------------------------------------------------------------------

export type DocsSubmitResult =
  | { ok: true; detail: unknown }
  | { ok: false; code: 'CLAIM_NOT_FOUND' | 'DOCS_NOT_PENDING' }

/** The customer's answer to a document request. Records newly provided documents,
 *  then re-runs triage with the full ladder: with the documents complete the claim
 *  falls through R3 to R4–R8 on its own facts (R6 may now fire — the advisory was
 *  never answered). A partial submission keeps the claim DOCS_PENDING and leaves
 *  status_updated_at untouched — the SLA clock only moves on a status change
 *  (same principle as reminders, decision #19). Re-sending an already-provided
 *  document is a no-op: nothing new, no event, no re-triage. */
export function addCustomerDocuments(claimId: string, docs: string[], at: string): DocsSubmitResult {
  const row = db.prepare('SELECT claim_id, policy_no, status FROM claims WHERE claim_id = ?').get(claimId) as
    | { claim_id: string; policy_no: string; status: string }
    | undefined
  if (!row) return { ok: false, code: 'CLAIM_NOT_FOUND' }
  if (row.status !== 'DOCS_PENDING') return { ok: false, code: 'DOCS_NOT_PENDING' }

  const existing = new Set(
    (db.prepare('SELECT doc_type FROM claim_documents WHERE claim_id = ?').all(claimId) as { doc_type: string }[]).map(
      (d) => d.doc_type,
    ),
  )
  const fresh = docs.filter((d) => !existing.has(d))
  if (fresh.length === 0) return { ok: true, detail: getClaimDetail(claimId) }

  const policy = getPolicyForEngine(row.policy_no)
  const claim = db
    .prepare(`
      SELECT c.claim_type, c.incident_date, c.reported_at,
             c.driver_had_valid_licence, c.alcohol_involved, c.commercial_use, c.cause
      FROM claims c WHERE c.claim_id = ?
    `)
    .get(claimId) as any
  const garage = db
    .prepare('SELECT network FROM garages g JOIN claims c ON c.garage_id = g.garage_id WHERE c.claim_id = ?')
    .get(claimId) as { network: number } | undefined
  if (!policy || !claim || !garage) return { ok: false, code: 'CLAIM_NOT_FOUND' }

  const submit = db.transaction(() => {
    const insertDoc = db.prepare('INSERT OR IGNORE INTO claim_documents (claim_id, doc_type) VALUES (?, ?)')
    for (const doc of fresh) insertDoc.run(claimId, doc)
    addEvent(claimId, at, 'customer', 'DOCS_SUBMITTED', `Customer provided: ${[...fresh].sort().join(', ')}`)

    const redecision = evaluateNewClaim({
      claim: {
        claim_type: claim.claim_type,
        incident_date: claim.incident_date,
        reported_at: claim.reported_at,
        declarations: {
          driver_had_valid_licence: !!claim.driver_had_valid_licence,
          alcohol_involved: !!claim.alcohol_involved,
          commercial_use: !!claim.commercial_use,
          cause: claim.cause,
        },
        documents_submitted: [...existing, ...fresh],
        estimate: db
          .prepare('SELECT item, part_type, amount_inr FROM claim_estimate_lines WHERE claim_id = ? ORDER BY id')
          .all(claimId) as any[],
      },
      policy,
      garage: { network: !!garage.network },
      priorClaimsOnPolicy: getPriorClaimsOnPolicy(row.policy_no, claimId),
    })

    if (redecision.status !== row.status) {
      db.prepare(`
        UPDATE claims
        SET status = ?, status_updated_at = ?, estimated_payable_inr = ?, approved_amount_inr = ?
        WHERE claim_id = ?
      `).run(
        redecision.status,
        at,
        redecision.estimatedPayableInr,
        redecision.status === 'FAST_TRACK_APPROVED' ? redecision.estimatedPayableInr : null,
        claimId,
      )
    }
    addEvent(claimId, at, 'system', 'TRIAGED', redecision.reason)
    for (const n of filingNotifications(redecision.status, {
      missingDocuments: redecision.missingDocuments,
      estimatedPayableInr: redecision.estimatedPayableInr,
      ncbAtStakeInr: redecision.ncbAtStakeInr,
    })) {
      addNotification(claimId, 'customer', n.template, n.payload, at)
    }
  })
  submit()
  return { ok: true, detail: getClaimDetail(claimId) }
}

// ---------------------------------------------------------------------------
// Document file uploads (photos / scans / PDFs), stored as BLOBs in the claims
// database. The customer sends actual files; a human on the ops dashboard
// confirms or rejects each one. On a DOCS_PENDING claim only a *confirmed* file
// makes its document "provided" — and that confirmation funnels through the same
// addCustomerDocuments path as every other submission, so the engine (R3→R8)
// stays the only decider of what the claim becomes next.
// ---------------------------------------------------------------------------

export const MAX_FILE_BYTES = 5 * 1024 * 1024
export const MAX_FILES_PER_UPLOAD = 4

export interface UploadedFileInput {
  file_name: string
  mime_type: string
  data: Buffer
}

export interface ClaimFileMeta {
  id: number
  claim_id: string
  doc_type: string
  file_name: string
  mime_type: string
  size_bytes: number
  status: 'PENDING' | 'CONFIRMED' | 'REJECTED'
  uploaded_at: string
  verified_at: string | null
  verified_by: string | null
  /** Who sent the file: the customer, or the workshop photographing the vehicle. */
  uploaded_by: 'customer' | 'garage'
  /** Where the bytes can be fetched (works directly as an <img src>). */
  url: string
}

const FILE_COLUMNS = 'id, claim_id, doc_type, file_name, mime_type, size_bytes, status, uploaded_at, verified_at, verified_by, uploaded_by'

function serializeFileRow(row: any): ClaimFileMeta {
  return {
    id: row.id,
    claim_id: row.claim_id,
    doc_type: row.doc_type,
    file_name: row.file_name,
    mime_type: row.mime_type,
    size_bytes: row.size_bytes,
    status: row.status,
    uploaded_at: row.uploaded_at,
    verified_at: row.verified_at,
    verified_by: row.verified_by,
    uploaded_by: row.uploaded_by,
    url: `/api/claims/${row.claim_id}/documents/files/${row.id}`,
  }
}

/** File metadata for a claim (never the bytes — those go through the file endpoint). */
export function listClaimFiles(claimId: string): ClaimFileMeta[] {
  const rows = db
    .prepare(`SELECT ${FILE_COLUMNS} FROM claim_document_files WHERE claim_id = ? ORDER BY id`)
    .all(claimId) as any[]
  return rows.map(serializeFileRow)
}

export type AddFilesResult =
  | { ok: false; code: 'CLAIM_NOT_FOUND' | 'BAD_DOC_TYPE' | 'NO_FILES'; message: string }
  | { ok: true; files: ClaimFileMeta[]; detail: unknown }

/** Stores the customer's uploaded files for one document type. Rows start PENDING —
 *  nothing here touches claim_documents or triage; verification is a human's call.
 *  Filing-time uploads behave the same (the ticked doc is already recorded there),
 *  so ops can still review what was attached. */
export function addClaimFiles(claimId: string, docType: string, files: UploadedFileInput[], at: string): AddFilesResult {
  const claim = db
    .prepare('SELECT claim_id, claim_type FROM claims WHERE claim_id = ?')
    .get(claimId) as { claim_id: string; claim_type: string } | undefined
  if (!claim) return { ok: false, code: 'CLAIM_NOT_FOUND', message: `No claim ${claimId}` }
  if (!files.length) return { ok: false, code: 'NO_FILES', message: 'Attach at least one file' }
  const allowed = REQUIRED_DOCS[claim.claim_type] ?? []
  if (!allowed.includes(docType)) {
    return { ok: false, code: 'BAD_DOC_TYPE', message: `${docType} is not a required document for a ${claim.claim_type} claim` }
  }

  const ids: number[] = []
  const insert = db.transaction(() => {
    const stmt = db
      .prepare(`INSERT INTO claim_document_files (claim_id, doc_type, file_name, mime_type, size_bytes, data, uploaded_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)`)
    for (const f of files) {
      const info = stmt.run(claimId, docType, f.file_name, f.mime_type, f.data.length, f.data, at)
      ids.push(Number(info.lastInsertRowid))
    }
    addEvent(
      claimId,
      at,
      'customer',
      'DOCS_UPLOADED',
      `Uploaded ${files.length} file(s) for ${docType}: ${files.map((f) => f.file_name).join(', ')}`,
    )
  })
  insert()

  const rows = ids.map((id) =>
    db.prepare(`SELECT ${FILE_COLUMNS} FROM claim_document_files WHERE id = ?`).get(id),
  ) as any[]
  return { ok: true, files: rows.map(serializeFileRow), detail: getClaimDetail(claimId) }
}

/** An uploaded file's bytes — the <img src> behind both dashboards' previews. */
export function getClaimFileBlob(claimId: string, fileId: number): { file_name: string; mime_type: string; data: Buffer } | null {
  const row = db
    .prepare('SELECT file_name, mime_type, data FROM claim_document_files WHERE claim_id = ? AND id = ?')
    .get(claimId, fileId) as { file_name: string; mime_type: string; data: Buffer } | undefined
  return row ?? null
}

export type VerifyFileResult =
  | { ok: false; code: 'FILE_NOT_FOUND'; message: string }
  | { ok: true; detail: unknown }

/** Ops verification of one uploaded file (the B4 principle: a human confirms).
 *  CONFIRMED → audited, and if the claim is waiting for documents the doc is
 *  recorded and triage re-runs (claim moves forward). REJECTED → audited, the
 *  customer is told to re-send, and the document stays missing. */
export function verifyClaimFile(claimId: string, fileId: number, decision: 'CONFIRMED' | 'REJECTED', at: string): VerifyFileResult {
  const file = db
    .prepare('SELECT id, doc_type, file_name FROM claim_document_files WHERE claim_id = ? AND id = ?')
    .get(claimId, fileId) as { id: number; doc_type: string; file_name: string } | undefined
  if (!file) return { ok: false, code: 'FILE_NOT_FOUND', message: `No file #${fileId} on claim ${claimId}` }

  const apply = db.transaction(() => {
    db.prepare('UPDATE claim_document_files SET status = ?, verified_at = ?, verified_by = ? WHERE id = ?').run(decision, at, 'ops', fileId)
    if (decision === 'CONFIRMED') {
      addEvent(claimId, at, 'ops', 'FILE_VERIFIED', `Confirmed ${file.file_name} (${file.doc_type})`)
    } else {
      addEvent(claimId, at, 'ops', 'FILE_REJECTED', `Rejected ${file.file_name} (${file.doc_type}) — customer asked to re-send`)
      addNotification(claimId, 'customer', 'DOCS_REJECTED', { claim_id: claimId, doc_type: file.doc_type, file_name: file.file_name }, at)
    }
  })
  apply()

  if (decision === 'CONFIRMED') {
    const claim = db.prepare('SELECT status, claim_type FROM claims WHERE claim_id = ?').get(claimId) as
      | { status: string; claim_type: string }
      | undefined
    // Only a document the claim type requires can move it forward — garage photos
    // on a theft claim are evidence, not a B1 document.
    if (claim?.status === 'DOCS_PENDING' && (REQUIRED_DOCS[claim.claim_type] ?? []).includes(file.doc_type)) {
      addCustomerDocuments(claimId, [file.doc_type], at)
    }
  }
  return { ok: true, detail: getClaimDetail(claimId) }
}
