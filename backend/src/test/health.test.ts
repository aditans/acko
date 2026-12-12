import { describe, expect, it } from 'vitest'
import app from '../app.js'

describe('health route', () => {
  it('exports an Express application', () => {
    expect(app).toBeDefined()
  })
})
