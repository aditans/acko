import type { ApiClient, HealthCheck, HealthResponse } from './types'

const healthPath = '/api/health'

function isHealthResponse(value: unknown): value is HealthResponse {
  if (typeof value !== 'object' || value === null || !('status' in value) || !('services' in value)) return false
  if (value.status !== 'healthy' && value.status !== 'degraded') return false
  if (typeof value.services !== 'object' || value.services === null || Array.isArray(value.services)) return false
  return Object.values(value.services).every((service) => typeof service === 'string')
}

async function requestHealth(): Promise<{ health: HealthResponse; check: HealthCheck }> {
  const startedAt = performance.now()
  const response = await fetch(healthPath, { headers: { Accept: 'application/json' } })
  const latency = Math.round(performance.now() - startedAt)

  if (!response.ok) throw new Error(`Health request failed with HTTP ${response.status}`)

  const body: unknown = await response.json()
  if (!isHealthResponse(body)) throw new Error('Health endpoint returned an invalid response')

  return {
    health: body,
    check: {
      check: 'Health endpoint',
      endpoint: healthPath,
      result: `${response.status} ${response.statusText}`,
      latency,
    },
  }
}

export const liveClient: ApiClient = {
  async getHealth(): Promise<HealthResponse> {
    const { health } = await requestHealth()
    return health
  },
  async listHealthChecks(): Promise<HealthCheck[]> {
    const { check } = await requestHealth()
    return [check]
  },
}