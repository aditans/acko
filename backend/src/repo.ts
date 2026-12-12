import { db } from './db.js'
import type { NewClaim } from './types.js'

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

/** Inserts the claim with its documents and estimate lines, logs the FILED event and the B4 ACK. */
export function createClaim(claim: NewClaim, status: string, at: string): void {
  const insert = db.transaction(() => {
    db.prepare(`
      INSERT INTO claims (claim_id, policy_no, claim_type, incident_date, reported_at, garage_id,
                          description, driver_had_valid_licence, alcohol_involved, commercial_use, cause,
                          status, status_updated_at, reminders_sent, last_reminder_at, approved_amount_inr)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL)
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
      status,
      at,
    )
    const insertDoc = db.prepare('INSERT OR IGNORE INTO claim_documents (claim_id, doc_type) VALUES (?, ?)')
    for (const doc of claim.documents_submitted) insertDoc.run(claim.claim_id, doc)
    const insertLine = db.prepare('INSERT INTO claim_estimate_lines (claim_id, item, part_type, amount_inr) VALUES (?, ?, ?, ?)')
    for (const line of claim.estimate) insertLine.run(claim.claim_id, line.item, line.part_type, line.amount_inr)

    addEvent(claim.claim_id, at, 'customer', 'FILED', `Claim filed (${claim.claim_type})`)
    addNotification(claim.claim_id, 'customer', 'ACK', { claim_id: claim.claim_id }, at)
  })
  insert()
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

  return {
    ...serializeClaimRow(row),
    policy: policy ? serializePolicy(policy) : null,
    garage: { garage_id: row.garage_id, name: row.garage_name, city: row.garage_city, network: !!row.garage_network },
    documents,
    estimate,
    flags,
    events,
    notifications,
  }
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
    if (newStatus === 'REJECTED' && current.status !== 'REJECTED') {
      addNotification(claimId, 'customer', 'REJECTED', { claim_id: claimId }, at)
    }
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
