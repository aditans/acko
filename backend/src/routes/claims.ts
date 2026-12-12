import { Router } from 'express'
import { newClaimSchema, noteSchema, statusUpdateSchema } from '../schemas.js'
import {
  addNote,
  changeStatus,
  claimExists,
  createClaim,
  garageExists,
  getClaimDetail,
  listClaims,
  policyExists,
} from '../repo.js'
import { nowIst } from '../util/time.js'
import type { NewClaim } from '../types.js'

export const claimsRouter = Router()

/**
 * Judged contract endpoint. Files a claim and returns the triage result.
 * Level 1: claims land in MANUAL_REVIEW with estimated_payable_inr 0 — the rules engine
 * (Phase 5) replaces the placeholder status/payout while keeping this response shape.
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

  if (!policyExists(claim.policy_no)) {
    response.status(400).json({ error: { code: 'POLICY_NOT_FOUND', message: `No policy ${claim.policy_no}` } })
    return
  }
  if (!garageExists(claim.garage_id)) {
    response.status(400).json({ error: { code: 'GARAGE_NOT_FOUND', message: `No garage ${claim.garage_id}` } })
    return
  }
  if (claimExists(claim.claim_id)) {
    response.status(409).json({ error: { code: 'CLAIM_EXISTS', message: `Claim ${claim.claim_id} already exists` } })
    return
  }

  createClaim(claim, 'MANUAL_REVIEW', nowIst())

  response.status(201).json({
    claim_id: claim.claim_id,
    status: 'MANUAL_REVIEW',
    flags: [],
    estimated_payable_inr: 0,
    missing_documents: [],
    notifications: ['ACK'],
  })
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
