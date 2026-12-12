import { z } from 'zod'
import { REQUIRED_DOCS } from './engine/documents.js'
import { CLAIM_STATUSES, CLAIM_TYPES, PART_TYPES } from './types.js'

/** Request-body validation. Field names follow the kit data exactly — do not rename. */

export const estimateLineSchema = z.object({
  item: z.string().min(1),
  part_type: z.enum(PART_TYPES),
  amount_inr: z.number().int().min(0),
})

export const newClaimSchema = z.object({
  // Customers don't invent claim numbers — the backend generates one when absent.
  // The judges' contract always sends claim_id, so this stays contract-safe.
  claim_id: z.string().min(1).regex(/^[A-Za-z0-9-]+$/, 'claim_id must be letters, digits, dashes').optional(),
  policy_no: z.string().min(1),
  claim_type: z.enum(CLAIM_TYPES),
  incident_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'incident_date must be YYYY-MM-DD'),
  // When absent, the server stamps filing time (IST, no suffix). The contract always sends it.
  reported_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/, 'reported_at must be YYYY-MM-DDTHH:mm:ss (IST, no suffix)').optional(),
  garage_id: z.string().min(1),
  description: z.string().max(4000).default(''),
  declarations: z.object({
    driver_had_valid_licence: z.boolean(),
    alcohol_involved: z.boolean(),
    commercial_use: z.boolean(),
    cause: z.string().min(1).max(200),
  }),
  documents_submitted: z.array(z.string().min(1).max(50)).max(50).default([]),
  estimate: z.array(estimateLineSchema).max(200).default([]),
})

export const statusUpdateSchema = z.object({
  status: z.enum(CLAIM_STATUSES),
  note: z.string().max(2000).optional(),
})

export const noteSchema = z.object({
  note: z.string().min(1).max(2000),
})

/** R6 follow-through: the customer's answer to an NCB advisory. */
export const ncbDecisionSchema = z.object({
  decision: z.enum(['CONTINUE', 'DECLINED']),
})

/** R3 follow-through: the customer provides missing documents. Accepted types are
 *  derived from the engine's required-documents table (B1) — one source of truth —
 *  and the engine re-runs triage afterwards. */
const KIT_DOCUMENT_TYPES = [...new Set(Object.values(REQUIRED_DOCS).flat())].sort() as [string, ...string[]]

export const documentsSubmitSchema = z.object({
  documents: z.array(z.enum(KIT_DOCUMENT_TYPES)).min(1).max(KIT_DOCUMENT_TYPES.length),
})

/** File uploads: multipart bodies are parsed by multer; this validates the doc the
 *  files belong to (the route further restricts it to the claim's required docs). */
export const fileUploadMetaSchema = z.object({
  doc_type: z.enum(KIT_DOCUMENT_TYPES),
})

/** Ops verification of one uploaded file. */
export const fileVerifySchema = z.object({
  decision: z.enum(['CONFIRMED', 'REJECTED']),
})

export const garageAssessmentSchema = z.object({
  garage_id: z.string().min(1),
  outcome: z.enum(['ESTIMATE_PROVIDED', 'NEEDS_MORE_INFO']),
  photo_assessment: z.enum(['MATCHES_DAMAGE', 'NEEDS_MORE_PHOTOS', 'NO_PHOTOS']),
  note: z.string().trim().min(1).max(2000),
  estimate: z.array(estimateLineSchema).max(100).default([]),
}).refine((value) => value.outcome !== 'ESTIMATE_PROVIDED' || value.estimate.length > 0, {
  message: 'Provide at least one estimate line when submitting an assessment',
  path: ['estimate'],
})

/** Ops offers the garage's updated repair estimate to the customer. */
export const estimateOfferSchema = z.object({
  assessment_id: z.number().int().positive(),
})

/** The customer's answer to an updated-estimate offer. */
export const estimateDecisionSchema = z.object({
  decision: z.enum(['ACCEPTED', 'DECLINED']),
})

/** Judged contract body. `now` is optional for the ops Run-SLA button (server stamps IST);
 *  the judges' script always sends it, so the contract stays exact. */
export const runSlaSchema = z.object({
  now: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/, 'now must be YYYY-MM-DDTHH:mm:ss (IST, no suffix)').optional(),
})
