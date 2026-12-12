import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type http from 'node:http'
import app from '../app.js'
import { seedDatabase } from '../seed.js'

let server: http.Server
let base: string

beforeAll(() => {
  server = app.listen(0)
  base = `http://localhost:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
})

async function request(pathname: string, method = 'GET', body?: unknown): Promise<{ status: number; json: any }> {
  const response = await fetch(base + pathname, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, json: await response.json() }
}

/** A 1x1 red PNG, so dispatch tests satisfy the damage-photo requirement. */
const RED_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

async function uploadPhoto(claimId: string, name = 'damage.png'): Promise<{ status: number; json: any }> {
  const form = new FormData()
  form.set('doc_type', 'PHOTOS')
  form.append('files', new Blob([RED_PNG], { type: 'image/png' }), name)
  const response = await fetch(`${base}/api/claims/${claimId}/documents/files`, { method: 'POST', body: form })
  return { status: response.status, json: await response.json() }
}

describe('garage review workflow', () => {
  it('refuses to dispatch a claim that has no damage photos yet', async () => {
    seedDatabase()
    const blocked = await request('/api/claims/CL-0101/garage-review', 'POST', {})
    expect(blocked.status).toBe(409)
    expect(blocked.json.error.code).toBe('PHOTOS_REQUIRED')

    const uploaded = await uploadPhoto('CL-0101')
    expect(uploaded.status).toBe(201)
    const sent = await request('/api/claims/CL-0101/garage-review', 'POST', {})
    expect(sent.status).toBe(201)
  })

  it('dispatches the claim, exposes its photos to the assigned garage, and stores an independent assessment', async () => {
    seedDatabase()
    const claimResponse = await request('/api/claims/CL-0101')
    const claim = claimResponse.json
    const originalEstimate = claim.estimate
    const originalStatus = claim.status

    await uploadPhoto('CL-0101')
    const sent = await request('/api/claims/CL-0101/garage-review', 'POST', {})
    expect(sent.status).toBe(201)
    expect(sent.json.review).toMatchObject({
      claim_id: 'CL-0101',
      garage_id: claim.garage.garage_id,
      status: 'PENDING',
    })

    const inbox = await request(`/api/garage/reviews?garage_id=${claim.garage.garage_id}`)
    expect(inbox.status).toBe(200)
    expect(inbox.json.reviews).toHaveLength(1)
    expect(inbox.json.reviews[0].claim.claim_id).toBe('CL-0101')

    const reviewId = sent.json.review.id
    const assessment = await request(`/api/garage/reviews/${reviewId}/assessments`, 'POST', {
      garage_id: claim.garage.garage_id,
      outcome: 'ESTIMATE_PROVIDED',
      photo_assessment: 'MATCHES_DAMAGE',
      note: 'Visible bumper damage is consistent with the reported impact.',
      estimate: [{ item: 'Front bumper repair', part_type: 'plastic', amount_inr: 9000 }],
    })

    expect(assessment.status).toBe(201)
    expect(assessment.json.review.status).toBe('ESTIMATE_SUBMITTED')
    expect(assessment.json.claim.status).toBe(originalStatus)
    expect(assessment.json.claim.estimate).toEqual(originalEstimate)
    expect(assessment.json.claim.garage_review.assessments[0]).toMatchObject({
      outcome: 'ESTIMATE_PROVIDED',
      photo_assessment: 'MATCHES_DAMAGE',
      estimate: [{ item: 'Front bumper repair', part_type: 'plastic', amount_inr: 9000 }],
    })
  })

  it('prevents a different garage from reading or submitting an assignment', async () => {
    seedDatabase()
    const claim = (await request('/api/claims/CL-0101')).json
    await uploadPhoto('CL-0101')
    const sent = await request('/api/claims/CL-0101/garage-review', 'POST', {})
    const otherGarageId = claim.garage.garage_id === 'G-01' ? 'G-11' : 'G-01'

    const detail = await request(`/api/garage/reviews/${sent.json.review.id}?garage_id=${otherGarageId}`)
    expect(detail.status).toBe(403)
    expect(detail.json.error.code).toBe('GARAGE_MISMATCH')

    const submission = await request(`/api/garage/reviews/${sent.json.review.id}/assessments`, 'POST', {
      garage_id: otherGarageId,
      outcome: 'NEEDS_MORE_INFO',
      photo_assessment: 'NEEDS_MORE_PHOTOS',
      note: 'Please upload clear photos of the damaged area.',
      estimate: [],
    })
    expect(submission.status).toBe(403)
  })

  it('lets ops resend a more-information request and preserves each garage response', async () => {
    seedDatabase()
    const claim = (await request('/api/claims/CL-0101')).json
    await uploadPhoto('CL-0101')
    const sent = await request('/api/claims/CL-0101/garage-review', 'POST', {})
    const reviewId = sent.json.review.id

    const requestInfo = await request(`/api/garage/reviews/${reviewId}/assessments`, 'POST', {
      garage_id: claim.garage.garage_id,
      outcome: 'NEEDS_MORE_INFO',
      photo_assessment: 'NEEDS_MORE_PHOTOS',
      note: 'Please upload a clearer close-up of the front bumper mounting points.',
      estimate: [],
    })
    expect(requestInfo.status).toBe(201)
    expect(requestInfo.json.review.status).toBe('MORE_INFO_REQUESTED')

    const resent = await request(`/api/claims/CL-0101/garage-review`, 'POST', {})
    expect(resent.status).toBe(201)
    expect(resent.json.review.status).toBe('PENDING')

    const submitted = await request(`/api/garage/reviews/${reviewId}/assessments`, 'POST', {
      garage_id: claim.garage.garage_id,
      outcome: 'ESTIMATE_PROVIDED',
      photo_assessment: 'MATCHES_DAMAGE',
      note: 'New photo confirms bumper damage; repair estimate attached below.',
      estimate: [{ item: 'Bumper replacement', part_type: 'plastic', amount_inr: 12000 }],
    })
    expect(submitted.json.review.status).toBe('ESTIMATE_SUBMITTED')
    expect(submitted.json.review.assessments).toHaveLength(2)
  })

  it('offers the garage estimate to the customer, who can go ahead or fall back', async () => {
    seedDatabase()
    const claim = (await request('/api/claims/CL-0101')).json
    await uploadPhoto('CL-0101')
    const sent = await request('/api/claims/CL-0101/garage-review', 'POST', {})
    const reviewId = sent.json.review.id
    const garageId = claim.garage.garage_id

    const assessment = await request(`/api/garage/reviews/${reviewId}/assessments`, 'POST', {
      garage_id: garageId,
      outcome: 'NEEDS_MORE_INFO',
      photo_assessment: 'NEEDS_MORE_PHOTOS',
      note: 'Need a close-up before quoting.',
      estimate: [],
    })
    expect(assessment.status).toBe(201)

    // An information request carries no offerable estimate.
    const badOffer = await request('/api/claims/CL-0101/estimate-offer', 'POST', {
      assessment_id: assessment.json.review.assessments[0].id,
    })
    expect(badOffer.status).toBe(409)
    expect(badOffer.json.error.code).toBe('NO_GARAGE_ESTIMATE')

    // Ops resends, the garage submits the real estimate, ops offers it.
    const resent = await request('/api/claims/CL-0101/garage-review', 'POST', {})
    expect(resent.status).toBe(201)
    const estimateAssessment = await request(`/api/garage/reviews/${reviewId}/assessments`, 'POST', {
      garage_id: garageId,
      outcome: 'ESTIMATE_PROVIDED',
      photo_assessment: 'MATCHES_DAMAGE',
      note: 'Bumper must be replaced, not repaired.',
      estimate: [{ item: 'Front bumper (replace)', part_type: 'plastic', amount_inr: 21000 }],
    })
    expect(estimateAssessment.status).toBe(201)
    const estimateAssessmentId = estimateAssessment.json.review.assessments[0].id

    // Offer the real estimate; the claim is untouched until the customer decides.
    const offered = await request('/api/claims/CL-0101/estimate-offer', 'POST', { assessment_id: estimateAssessmentId })
    expect(offered.status).toBe(201)
    expect(offered.json.estimate_offer).toMatchObject({
      status: 'PENDING',
      proposed_total_inr: 21000,
      customer_total_inr: claim.estimate.reduce((sum: number, l: any) => sum + l.amount_inr, 0),
    })
    expect(offered.json.estimate).toEqual(claim.estimate)

    // Only one pending offer at a time.
    const again = await request('/api/claims/CL-0101/estimate-offer', 'POST', { assessment_id: estimateAssessmentId })
    expect(again.status).toBe(409)
    expect(again.json.error.code).toBe('OFFER_PENDING')

    // Customer goes ahead: the estimate and payable are replaced, the choice is audited.
    const accepted = await request('/api/claims/CL-0101/estimate-offer/decision', 'POST', { decision: 'ACCEPTED' })
    expect(accepted.status).toBe(200)
    expect(accepted.json.estimate_offer.status).toBe('ACCEPTED')
    expect(accepted.json.estimate).toEqual([{ id: expect.any(Number), item: 'Front bumper (replace)', part_type: 'plastic', amount_inr: 21000 }])
    expect(accepted.json.estimated_payable_inr).toBe(offered.json.estimate_offer.proposed_payable_inr)
    const acceptedEvent = accepted.json.events.find((e: any) => e.type === 'ESTIMATE_DECIDED')
    expect(acceptedEvent.detail).toContain('accepted')

    // Nothing left to decide.
    const exhausted = await request('/api/claims/CL-0101/estimate-offer/decision', 'POST', { decision: 'DECLINED' })
    expect(exhausted.status).toBe(409)
    expect(exhausted.json.error.code).toBe('NO_PENDING_OFFER')
  })

  it('lets the customer fall back to the original estimate', async () => {
    seedDatabase()
    const claim = (await request('/api/claims/CL-0101')).json
    await uploadPhoto('CL-0101')
    const sent = await request('/api/claims/CL-0101/garage-review', 'POST', {})
    const assessment = await request(`/api/garage/reviews/${sent.json.review.id}/assessments`, 'POST', {
      garage_id: claim.garage.garage_id,
      outcome: 'ESTIMATE_PROVIDED',
      photo_assessment: 'MATCHES_DAMAGE',
      note: 'Higher total after inspection.',
      estimate: [{ item: 'Full panel respray', part_type: 'paint', amount_inr: 30000 }],
    })
    const offered = await request('/api/claims/CL-0101/estimate-offer', 'POST', {
      assessment_id: assessment.json.review.assessments[0].id,
    })
    expect(offered.status).toBe(201)

    const declined = await request('/api/claims/CL-0101/estimate-offer/decision', 'POST', { decision: 'DECLINED' })
    expect(declined.status).toBe(200)
    expect(declined.json.estimate_offer.status).toBe('DECLINED')
    expect(declined.json.estimate).toEqual(claim.estimate)
    expect(declined.json.estimated_payable_inr).toBe(claim.estimated_payable_inr)
  })
})