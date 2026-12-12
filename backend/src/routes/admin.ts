import { Router } from 'express'
import { seedDatabase } from '../seed.js'
import { runSla } from '../repo.js'
import { runSlaSchema } from '../schemas.js'
import { nowIst } from '../util/time.js'

export const adminRouter = Router()

/** Resets the database to exactly the seed data (seed_claims.json). Judged contract endpoint. */
adminRouter.post('/admin/reset', (_request, response) => {
  seedDatabase()
  response.json({ ok: true })
})

/** Runs the B5 SLA job (S1 reminders, S2 auto-close, S3 breach alerts). Judged contract endpoint.
 *  The judges always pass { now }; when absent (the ops Run-SLA button) the server stamps IST. */
adminRouter.post('/admin/run-sla', (request, response) => {
  const parsed = runSlaSchema.safeParse(request.body ?? {})
  if (!parsed.success) {
    response.status(400).json({
      error: { code: 'INVALID_NOW', message: 'Body must be { now } with an IST timestamp (no timezone suffix)', details: parsed.error.issues },
    })
    return
  }
  const actions = runSla(parsed.data.now ?? nowIst())
  response.json({ actions })
})
