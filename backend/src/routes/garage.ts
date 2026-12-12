import { Router } from 'express'
import { z } from 'zod'
import { garageAssessmentSchema } from '../schemas.js'
import {
  dispatchGarageReview,
  garageExists,
  getGarageReviewForGarage,
  listGarageReviewInbox,
  submitGarageAssessment,
} from '../repo.js'
import { nowIst } from '../util/time.js'

export const garageRouter = Router()

const garageIdSchema = z.string().min(1)

/** Ops dispatches a claim to the garage already selected during customer filing. */
garageRouter.post('/claims/:claimId/garage-review', (request, response) => {
  const result = dispatchGarageReview(request.params.claimId, nowIst())
  if (!result.ok) {
    const status = result.code === 'CLAIM_NOT_FOUND' ? 404 : 409
    response.status(status).json({
      error: { code: result.code, message: result.message },
    })
    return
  }
  response.status(201).json({ review: result.review })
})

/** Demo garage inbox, scoped to one garage identifier. */
garageRouter.get('/garage/reviews', (request, response) => {
  const parsed = garageIdSchema.safeParse(request.query.garage_id)
  if (!parsed.success) {
    response.status(400).json({ error: { code: 'GARAGE_REQUIRED', message: 'Provide garage_id to load its review inbox.' } })
    return
  }
  if (!garageExists(parsed.data)) {
    response.status(404).json({ error: { code: 'GARAGE_NOT_FOUND', message: `No garage ${parsed.data}` } })
    return
  }
  response.json({ reviews: listGarageReviewInbox(parsed.data) })
})

garageRouter.get('/garage/reviews/:reviewId', (request, response) => {
  const reviewId = Number(request.params.reviewId)
  const parsedGarage = garageIdSchema.safeParse(request.query.garage_id)
  if (!Number.isInteger(reviewId) || reviewId <= 0 || !parsedGarage.success) {
    response.status(400).json({ error: { code: 'INVALID_REVIEW_REQUEST', message: 'Provide a positive review ID and garage_id.' } })
    return
  }
  const result = getGarageReviewForGarage(reviewId, parsedGarage.data)
  if (!result.ok) {
    response.status(result.code === 'REVIEW_NOT_FOUND' ? 404 : 403).json({
      error: { code: result.code, message: result.message },
    })
    return
  }
  response.json(result)
})

garageRouter.post('/garage/reviews/:reviewId/assessments', (request, response) => {
  const reviewId = Number(request.params.reviewId)
  const parsed = garageAssessmentSchema.safeParse(request.body)
  if (!Number.isInteger(reviewId) || reviewId <= 0) {
    response.status(400).json({ error: { code: 'INVALID_REVIEW_ID', message: 'reviewId must be a positive integer.' } })
    return
  }
  if (!parsed.success) {
    response.status(400).json({
      error: { code: 'INVALID_GARAGE_ASSESSMENT', message: 'Assessment is incomplete or invalid.', details: parsed.error.issues },
    })
    return
  }
  const result = submitGarageAssessment(reviewId, parsed.data.garage_id, parsed.data, nowIst())
  if (!result.ok) {
    const status = result.code === 'REVIEW_NOT_FOUND' ? 404 : result.code === 'GARAGE_MISMATCH' ? 403 : 409
    response.status(status).json({ error: { code: result.code, message: result.message } })
    return
  }
  response.status(201).json({ review: result.review, claim: result.claim })
})