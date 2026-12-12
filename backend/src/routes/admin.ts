import { Router } from 'express'
import { seedDatabase } from '../seed.js'

export const adminRouter = Router()

/** Resets the database to exactly the seed data (seed_claims.json). Judged contract endpoint. */
adminRouter.post('/admin/reset', (_request, response) => {
  seedDatabase()
  response.json({ ok: true })
})
