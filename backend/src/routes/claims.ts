import express, { Router, type NextFunction, type Request, type Response } from 'express'
import multer from 'multer'
import { estimateDecisionSchema, estimateOfferSchema, fileUploadMetaSchema, fileVerifySchema, ncbDecisionSchema, newClaimSchema, noteSchema, statusUpdateSchema, documentsSubmitSchema } from '../schemas.js'
import {
  MAX_FILE_BYTES,
  MAX_FILES_PER_UPLOAD,
  addClaimFiles,
  addCustomerDocuments,
  addNote,
  applyNcbDecision,
  changeStatus,
  createEstimateOffer,
  decideEstimateOffer,
  fileNewClaim,
  filingResponse,
  getClaimDetail,
  getClaimFileBlob,
  getNotificationFeed,
  listClaims,
  queueSummary,
  verifyClaimFile,
  type UploadedFileInput,
} from '../repo.js'
import { nowIst } from '../util/time.js'
import type { NewClaim } from '../types.js'

export const claimsRouter = Router()

// --- Document file uploads (images / PDFs), stored in the claims DB -----------

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'application/pdf',
])

const fileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES_PER_UPLOAD },
  fileFilter: (_request, file, callback) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      callback(new Error(`Unsupported file type (${file.mimetype}). Send an image (JPG, PNG, WebP, GIF, HEIC) or a PDF.`))
      return
    }
    callback(null, true)
  },
})

/** Runs multer and turns its errors into the API's {"error":{code,message}} shape
 *  instead of the generic 500 handler. */
export function uploadFilesMiddleware(request: Request, response: Response, next: NextFunction): void {
  fileUpload.array('files', MAX_FILES_PER_UPLOAD)(request, response, (error) => {
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        response.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: `Each file must be ${MAX_FILE_BYTES / (1024 * 1024)} MB or smaller.` } })
        return
      }
      response.status(400).json({ error: { code: 'INVALID_UPLOAD', message: error.message } })
      return
    }
    if (error) {
      response.status(400).json({ error: { code: 'UNSUPPORTED_FILE_TYPE', message: error.message } })
      return
    }
    next()
  })
}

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

/** The customer sends the actual files (photos / scans / PDFs) for a required
 *  document. Files are stored in the database and stay PENDING until a human on
 *  the ops dashboard confirms them — only then does the document count as
 *  provided and the engine re-run. Multipart/form-data: `doc_type` + `files`. */
claimsRouter.post('/claims/:claimId/documents/files', uploadFilesMiddleware, (request, response) => {
  const claimId = request.params.claimId
  const parsed = fileUploadMetaSchema.safeParse({ doc_type: (request.body as { doc_type?: unknown }).doc_type })
  if (!parsed.success) {
    response.status(400).json({
      error: { code: 'INVALID_UPLOAD', message: 'Multipart body must include doc_type (a kit document type) and files', details: parsed.error.issues },
    })
    return
  }
  const multerFiles = request.files
  const files: UploadedFileInput[] = (Array.isArray(multerFiles) ? multerFiles : []).map((f) => ({
    file_name: f.originalname,
    mime_type: f.mimetype,
    data: f.buffer,
  }))
  const result = addClaimFiles(claimId, parsed.data.doc_type, files, nowIst())
  if (!result.ok) {
    const status = result.code === 'CLAIM_NOT_FOUND' ? 404 : 400
    response.status(status).json({ error: { code: result.code, message: result.message } })
    return
  }
  response.status(201).json({ files: result.files, claim: result.detail })
})

/** Serves one uploaded file's bytes — the <img src> behind the customer's
 *  previews and the ops dashboard's verification view. */
claimsRouter.get('/claims/:claimId/documents/files/:fileId', (request, response) => {
  const fileId = Number(request.params.fileId)
  if (!Number.isInteger(fileId) || fileId <= 0) {
    response.status(400).json({ error: { code: 'INVALID_FILE_ID', message: 'fileId must be a positive integer' } })
    return
  }
  const blob = getClaimFileBlob(request.params.claimId, fileId)
  if (!blob) {
    response.status(404).json({ error: { code: 'FILE_NOT_FOUND', message: `No file #${request.params.fileId} on claim ${request.params.claimId}` } })
    return
  }
  response.setHeader('Content-Type', blob.mime_type)
  response.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(blob.file_name)}"`)
  response.setHeader('Cache-Control', 'private, max-age=300')
  response.send(blob.data)
})

/** Ops verification of an uploaded file — the human step the customer's
 *  "awaiting confirmation" state waits on. Confirming a file on a DOCS_PENDING
 *  claim records the document and re-runs triage; rejecting asks the customer
 *  to re-send. Returns the refreshed claim detail. */
claimsRouter.post('/claims/:claimId/documents/files/:fileId/verify', (request, response) => {
  const parsed = fileVerifySchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({
      error: { code: 'INVALID_VERIFICATION', message: 'Body must be { decision: "CONFIRMED" | "REJECTED" }', details: parsed.error.issues },
    })
    return
  }
  const fileId = Number(request.params.fileId)
  if (!Number.isInteger(fileId) || fileId <= 0) {
    response.status(400).json({ error: { code: 'INVALID_FILE_ID', message: 'fileId must be a positive integer' } })
    return
  }
  const result = verifyClaimFile(request.params.claimId, fileId, parsed.data.decision, nowIst())
  if (!result.ok) {
    response.status(404).json({ error: { code: result.code, message: result.message } })
    return
  }
  response.json(result.detail)
})

/** Ops turns a garage assessment into a customer-facing updated-estimate offer.
 *  The payable amount is recalculated by the engine on the garage's lines; the
 *  claim itself changes only if the customer goes ahead. */
claimsRouter.post('/claims/:claimId/estimate-offer', (request, response) => {
  const parsed = estimateOfferSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({
      error: { code: 'INVALID_ESTIMATE_OFFER', message: 'Body must be { assessment_id }', details: parsed.error.issues },
    })
    return
  }
  const result = createEstimateOffer(request.params.claimId, parsed.data.assessment_id, nowIst())
  if (!result.ok) {
    const status = result.code === 'CLAIM_NOT_FOUND' ? 404 : 409
    response.status(status).json({ error: { code: result.code, message: result.message } })
    return
  }
  response.status(201).json(result.detail)
})

/** The customer's answer to an updated-estimate offer: go ahead (the claim's
 *  estimate and payable are replaced) or fall back (nothing changes). */
claimsRouter.post('/claims/:claimId/estimate-offer/decision', (request, response) => {
  const parsed = estimateDecisionSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({
      error: { code: 'INVALID_ESTIMATE_DECISION', message: 'Body must be { decision: "ACCEPTED" | "DECLINED" }', details: parsed.error.issues },
    })
    return
  }
  const result = decideEstimateOffer(request.params.claimId, parsed.data.decision, nowIst())
  if (!result.ok) {
    const status = result.code === 'CLAIM_NOT_FOUND' ? 404 : 409
    response.status(status).json({ error: { code: result.code, message: result.message } })
    return
  }
  response.json(result.detail)
})
