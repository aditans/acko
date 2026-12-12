import { Router } from 'express'
import { ncbDecisionSchema, newClaimSchema, noteSchema, statusUpdateSchema, documentsSubmitSchema } from '../schemas.js'
import {
  addCustomerDocuments,
  addNote,
  applyNcbDecision,
  changeStatus,
  fileNewClaim,
  filingResponse,
  getClaimDetail,
  getNotificationFeed,
  listClaims,
  queueSummary,
} from '../repo.js'
import { nowIst } from '../util/time.js'
import type { NewClaim } from '../types.js'

export const claimsRouter = Router()

/**
 * Judged contract endpoint. Files a claim through the product's one shared
 * filing core (repo.fileNewClaim — the same path the Level 3 chat agent files
 * through) and returns the engine decision: payout, B1 docs, B2 flags, R1-R8
 * triage, B4 outbox.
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

  const result = fileNewClaim(claim)
  if (!result.ok) {
    response.status(result.code === 'CLAIM_EXISTS' ? 409 : 400).json({
      error: { code: result.code, message: result.message },
    })
    return
  }
  response.status(201).json(filingResponse(result.filed.claim_id, result.decision))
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
