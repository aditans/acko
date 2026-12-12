import { Router } from 'express'
import { db } from '../db.js'
import { serializePolicy } from '../repo.js'

/** Reference data for both apps: policy lookup (customer filing) and the garage picker. */

export const directoryRouter = Router()

// Customer filing step 1: identify the policy by number + registration.
directoryRouter.get('/policies/lookup', (request, response) => {
  const { policy_no, reg_no } = request.query as Record<string, string | undefined>
  if (!policy_no || !reg_no) {
    response.status(400).json({ error: { code: 'MISSING_PARAMS', message: 'policy_no and reg_no are required' } })
    return
  }
  const policy = db
    .prepare('SELECT * FROM policies WHERE policy_no = ? AND UPPER(reg_no) = UPPER(?)')
    .get(policy_no.trim(), reg_no.trim()) as any | undefined
  if (!policy) {
    response.status(404).json({
      error: { code: 'POLICY_NOT_FOUND', message: 'No policy matches that policy number and registration. Check both and try again.' },
    })
    return
  }
  response.json(serializePolicy(policy))
})

directoryRouter.get('/garages', (request, response) => {
  const { city } = request.query as Record<string, string | undefined>
  const rows = (
    city
      ? db.prepare('SELECT * FROM garages WHERE city = ? ORDER BY name').all(city)
      : db.prepare('SELECT * FROM garages ORDER BY name').all()
  ) as any[]
  response.json({
    garages: rows.map((g) => ({ garage_id: g.garage_id, name: g.name, city: g.city, network: !!g.network })),
  })
})
