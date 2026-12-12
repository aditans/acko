export type HealthResponse = {
  status: 'healthy' | 'degraded'
  services: Record<string, string>
}

export type HealthCheck = {
  check: string
  endpoint: string
  result: string
  latency: number
}

export type ApiClient = {
  getHealth: () => Promise<HealthResponse>
  listHealthChecks: () => Promise<HealthCheck[]>
}
