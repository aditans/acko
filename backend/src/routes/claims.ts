import { Router } from 'express'
import { ncbDecisionSchema, newClaimSchema, noteSchema, statusUpdateSchema, documentsSubmitSchema } from '../schemas.js'
import {
  addCustomerDocuments,
  addNote,
  applyNcbDecision,
  changeStatus,
  claimExists,
  createClaim,
  getClaimDetail,
  getGarageForEngine,
  getNotificationFeed,
  getPolicyForEngine,
  getPriorClaimsOnPolicy,
  listClaims,
  queueSummary,
} from '../repo.js'
import { nowIst } from '../util/time.js'
import { db } from '../db.js'
import { evaluateNewClaim } from '../engine/index.js'
import type { NewClaim } from '../types.js'

export const claimsRouter = Router()

/** Next free CL- number after the highest existing one (seed ends at CL-0116 -> CL-0117). */
function nextClaimId(): string {
  const rows = db.prepare('SELECT claim_id FROM claims').all() as { claim_id: string }[]
  let max = 100
  for (const row of rows) {
    const match = /^CL-(\d+)$/.exec(row.claim_id)
    if (match) max = Math.max(max, Number(match[1]))
  }
  return `CL-${String(max + 1).padStart(4, '0')}`
}

/**
 * Judged contract endpoint. Files a claim, runs the Level 2 engine (payout,
 * B1 docs, B2 flags, R1-R8 triage, B4 outbox) and returns the decision.
 * The engine is pure; all DB reads happen here and get passed in.
 */
claimsRouter.post('/claims', (request, response) => {
  const parsed = newClaimSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({
      error: { code: 'INVALID_CLAIM', message: 'Claim body failed validation', details: parsed.error.issues },
    })
    return
  }
  const claim = parsed.data as NewClaim

  const policy = getPolicyForEngine(claim.policy_no)
  if (!policy) {
    response.status(400).json({ error: { code: 'POLICY_NOT_FOUND', message: `No policy ${claim.policy_no}` } })
    return
  }
  const garage = getGarageForEngine(claim.garage_id)
  if (!garage) {
    response.status(400).json({ error: { code: 'GARAGE_NOT_FOUND', message: `No garage ${claim.garage_id}` } })
    return
  }

  // Customer filings may omit claim_id: continue the seed sequence (CL-0116 -> CL-0117...).
  let claimId = claim.claim_id ?? nextClaimId()
  if (claimExists(claimId)) {
    if (claim.claim_id) {
      response.status(409).json({ error: { code: 'CLAIM_EXISTS', message: `Claim ${claimId} already exists` } })
      return
    }
    // Generated collision (impossible unless seeds were replaced) — try the next number.
    do {
      claimId = nextClaimId()
    } while (claimExists(claimId))
  }

  const filed: NewClaim = { ...claim, claim_id: claimId, reported_at: claim.reported_at ?? nowIst() }

  // Prior claims are read *before* the insert so the new claim never counts as its
  // own duplicate and is not yet an "approved claim" for the M-5 zero-dep limit.
  const priorClaims = getPriorClaimsOnPolicy(filed.policy_no)
  const decision = evaluateNewClaim({ claim: filed, policy, garage, priorClaimsOnPolicy: priorClaims })

  createClaim(filed, decision, nowIst())

  response.status(201).json({
    claim_id: filed.claim_id,
    status: decision.status,
    flags: decision.flags,
    estimated_payable_inr: decision.estimatedPayableInr,
    missing_documents: decision.missingDocuments,
    notifications: ['ACK', ...decision.notifications.map((n) => n.template)],
  })
})

/** Stat chips: counts over the whole queue regardless of the table's active filters. */
claimsRouter.get('/claims/summary', (_request, response) => {
  response.json(queueSummary())
})

/** Ops queue with the filters and sorting an ops person actually needs. */
claimsRouter.get('/claims', (request, response) => {
  const q = request.query as Record<string, string | undefined>
  const claims = listClaims({
    status: q.status,
    policy_no: q.policy_no,
    claim_type: q.claim_type,
    flag: q.flag,
    q: q.q,
    sort: q.sort,
    order: q.order,
    limit: q.limit ? Number(q.limit) : undefined,
  })
  response.json({ claims })
})

/** The desk-wide B4 outbox feed — every notification, newest first, holder + claim
 *  status joined in. Read-only; powers the automation console (:3002). */
claimsRouter.get('/notifications', (_request, response) => {
  response.json({ notifications: getNotificationFeed() })
})

claimsRouter.get('/claims/:claimId', (request, response) => {
  const detail = getClaimDetail(request.params.claimId)
  if (!detail) {
    response.status(404).json({ error: { code: 'CLAIM_NOT_FOUND', message: `No claim ${request.params.claimId}` } })
    return
  }
  response.json(detail)
})

/** Ops action: change status (audited). A confirmed rejection is what unlocks telling the customer. */
claimsRouter.patch('/claims/:claimId/status', (request, response) => {
  const parsed = statusUpdateSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({
      error: { code: 'INVALID_STATUS_CHANGE', message: 'Body must be { status, note? }', details: parsed.error.issues },
    })
    return
  }
  const result = changeStatus(request.params.claimId, parsed.data.status, parsed.data.note, nowIst())
  if (!result) {
    response.status(404).json({ error: { code: 'CLAIM_NOT_FOUND', message: `No claim ${request.params.claimId}` } })
    return
  }
  response.json(result.detail)
})

claimsRouter.post('/claims/:claimId/notes', (request, response) => {
  const parsed = noteSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({
      error: { code: 'INVALID_NOTE', message: 'Body must be { note }', details: parsed.error.issues },
    })
    return
  }
  const detail = addNote(request.params.claimId, parsed.data.note, nowIst())
  if (!detail) {
    response.status(404).json({ error: { code: 'CLAIM_NOT_FOUND', message: `No claim ${request.params.claimId}` } })
    return
  }
  response.status(201).json(detail)
})

/** R6 follow-through (PO-confirmed): the customer's Continue / Decline on an NCB advisory.
 *  Continue re-runs triage with R6 acknowledged; Decline withdraws the claim. */
claimsRouter.post('/claims/:claimId/ncb-decision', (request, response) => {
  const parsed = ncbDecisionSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({
      error: { code: 'INVALID_NCB_DECISION', message: 'Body must be { decision: "CONTINUE" | "DECLINED" }', details: parsed.error.issues },
    })
    return
  }
  const result = applyNcbDecision(request.params.claimId, parsed.data.decision, nowIst())
  if (!result.ok) {
    const messages: Record<string, string> = {
      CLAIM_NOT_FOUND: `No claim ${request.params.claimId}`,
      NCB_NOT_PENDING: 'This claim is not waiting on an NCB decision',
      NCB_ALREADY_DECIDED: 'The customer already answered the NCB advisory on this claim',
    }
    response.status(result.code === 'CLAIM_NOT_FOUND' ? 404 : 409).json({
      error: { code: result.code, message: messages[result.code] },
    })
    return
  }
  response.json(result.detail)
})

/** R3 follow-through: the customer provides missing documents. The server records
 *  them and re-runs triage — completed documents let the claim continue down the
 *  ladder (R4–R8) on its own facts, and R6 may now fire with its advisory. */
claimsRouter.post('/claims/:claimId/documents', (request, response) => {
  const parsed = documentsSubmitSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({
      error: { code: 'INVALID_DOCUMENTS', message: 'Body must be { documents: [...] } using the kit document types', details: parsed.error.issues },
    })
    return
  }
  const result = addCustomerDocuments(request.params.claimId, parsed.data.documents, nowIst())
  if (!result.ok) {
    const messages: Record<string, string> = {
      CLAIM_NOT_FOUND: `No claim ${request.params.claimId}`,
      DOCS_NOT_PENDING: 'This claim is not waiting for documents',
    }
    response.status(result.code === 'CLAIM_NOT_FOUND' ? 404 : 409).json({
      error: { code: result.code, message: messages[result.code] },
    })
    return
  }
  response.json(result.detail)
})
