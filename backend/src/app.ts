import express, { type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'

const app = express()
app.use(express.json())

const healthSchema = z.object({
  status: z.enum(['healthy', 'degraded']),
  services: z.record(z.string(), z.string()),
})

app.get('/api/health', (_request: Request, response: Response) => {
  const result = healthSchema.parse({ status: 'healthy', services: {} })
  response.status(200).json(result)
})

app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
  if (error instanceof z.ZodError) {
    response.status(503).json({
      error: { code: 'HEALTH_RESPONSE_INVALID', message: 'Health response validation failed', details: error.issues },
    })
    return
  }

  response.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
  })
})

const port = Number(process.env.PORT ?? 8000)

if (process.env.NODE_ENV !== 'test') {
  app.listen(port, () => {
    console.log(`Acko API listening on http://localhost:${port}`)
  })
}

export default app
