import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type http from 'node:http'
import app from '../app.js'
import { seedDatabase } from '../seed.js'
import { runAgentTurn, type AgentEvent } from '../agent/loop.js'
import { executeAgentTool } from '../agent/tools.js'
import type { ModelFn, ModelReply } from '../agent/llm.js'

const here = path.dirname(fileURLToPath(import.meta.url))

const practice = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'seed', 'practice_claims.json'), 'utf-8')) as { claims: any[] }
const policies = JSON.parse(fs.readFileSync(path.join(here, '..', '..', 'seed', 'policies.json'), 'utf-8')) as {
  policies: { policy_no: string; city: string; vehicle: { reg_no: string } }[]
}
const pc1 = practice.claims.find((c) => c.claim_id === 'PC-1')!
const mp1006 = policies.policies.find((p) => p.policy_no === pc1.policy_no)!

/** PC-1's draft as the model would assemble it — the scorer-verified vector:
 *  FAST_TRACK_APPROVED, ₹6,750, no flags, no missing documents. */
const draft = {
  policy_no: pc1.policy_no,
  claim_type: pc1.claim_type,
  incident_date: pc1.incident_date,
  reported_at: pc1.reported_at,
  garage_id: pc1.garage_id,
  description: pc1.description,
  declarations: pc1.declarations,
  documents_submitted: pc1.documents_submitted,
  estimate: pc1.estimate,
}

/** A scripted stand-in for the LLM gateway — one entry per round. Tests exercise
 *  the loop's real logic (tool dispatch, confirm gate, event order); only the
 *  model's side of the conversation is fake. */
type Round = { tool_calls?: { name: string; args: Record<string, unknown> }[]; text?: string }
function scriptedModel(rounds: Round[]): ModelFn {
  let i = 0
  return async (): Promise<ModelReply> => {
    const round = rounds[Math.min(i++, rounds.length - 1)]
    if (round.text !== undefined || !round.tool_calls) return { content: round.text ?? '' }
    return {
      content: '',
      tool_calls: round.tool_calls.map((c, j) => ({
        id: `call-${i}-${j}`,
        type: 'function' as const,
        function: { name: c.name, arguments: JSON.stringify(c.args) },
      })),
    }
  }
}

async function runTurn(model: ModelFn, confirmed: boolean): Promise<AgentEvent[]> {
  const events: AgentEvent[] = []
  for await (const event of runAgentTurn({
    messages: [{ role: 'user', content: 'I had an accident — here are my details.' }],
    confirmed,
    model,
  })) {
    events.push(event)
  }
  return events
}

let server: http.Server
let base: string

beforeAll(() => {
  seedDatabase()
  server = app.listen(0)
  base = `http://localhost:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
})

async function post(pathname: string, body: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(base + pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, json: (await res.json()) as any }
}

// Decision #56: the agent acts only through tools, streams every call, never
// files without the customer's button, and when it does file, uses the same
// audited path as POST /claims (FILED_VIA_AGENT, actor 'agent').
describe('Level 3 agent tool-loop (decision #56)', () => {
  it('streams each tool call in order and grounds the preview in the real engine', async () => {
    const events = await runTurn(
      scriptedModel([
        { tool_calls: [{ name: 'lookup_policy', args: { policy_no: mp1006.policy_no, reg_no: mp1006.vehicle.reg_no } }] },
        { tool_calls: [{ name: 'list_garages', args: { city: mp1006.city } }] },
        { tool_calls: [{ name: 'preview_claim', args: draft }] },
        { tool_calls: [{ name: 'file_claim', args: draft }] },
        { text: 'Here is your summary — press "File this claim" when ready.' },
      ]),
      false,
    )

    // Every step is visible, in the order the assistant took it.
    expect(events.map((e) => e.type)).toEqual([
      'tool_call',
      'tool_result',
      'tool_call',
      'tool_result',
      'tool_call',
      'tool_result',
      'tool_call',
      'tool_result',
      'text',
      'done',
    ])
    expect(events.filter((e) => e.type === 'tool_call').map((e) => (e as any).name)).toEqual([
      'lookup_policy',
      'list_garages',
      'preview_claim',
      'file_claim',
    ])

    const [lookup, garages, preview, file] = events.filter((e) => e.type === 'tool_result') as { name: string; result: any }[]

    // lookup_policy found the real policy
    expect(lookup.result.policy_no).toBe(mp1006.policy_no)
    expect(lookup.result.vehicle.reg_no).toBe(mp1006.vehicle.reg_no)

    // list_garages returned garages in the policy's city
    expect(garages.result.garages.length).toBeGreaterThan(0)
    expect(garages.result.garages.every((g: any) => g.city === mp1006.city)).toBe(true)

    // preview_claim ran the actual Level 2 engine on the scorer-verified PC-1 vector
    expect(preview.result.filed).toBe(false)
    expect(preview.result.status).toBe('FAST_TRACK_APPROVED')
    expect(preview.result.rule_id).toBe('R7')
    expect(preview.result.estimated_payable_inr).toBe(6750)
    expect(preview.result.flags).toEqual([])
    expect(preview.result.missing_documents).toEqual([])
    expect(preview.result.notifications).toEqual(['ACK', 'APPROVED'])

    // file_claim refused: the customer has not pressed the button yet
    expect(file.result.error).toBe('CUSTOMER_CONFIRMATION_REQUIRED')
    expect(events.some((e) => e.type === 'filed')).toBe(false)

    // And nothing was written
    const queue = await (await fetch(`${base}/api/claims?policy_no=${mp1006.policy_no}`)).json()
    expect(queue.claims).toHaveLength(2) // the two seed claims, nothing more
  })

  it('files through the shared audited path once the customer confirms', async () => {
    const events = await runTurn(
      scriptedModel([
        { tool_calls: [{ name: 'file_claim', args: draft }] },
        { text: 'Filed! Your claim number is shown in the app.' },
      ]),
      true,
    )

    const filed = events.find((e) => e.type === 'filed') as { claim_id: string } | undefined
    expect(filed).toBeDefined()

    const detail = await (await fetch(`${base}/api/claims/${filed!.claim_id}`)).json()
    expect(detail.status).toBe('FAST_TRACK_APPROVED')
    expect(detail.estimated_payable_inr).toBe(6750)
    // plan §7: the write is audited with actor 'agent'
    const agentEvent = detail.events.find((e: any) => e.actor === 'agent' && e.type === 'FILED_VIA_AGENT')
    expect(agentEvent).toBeDefined()
    // Same B4 outbox as a wizard filing
    const templates = detail.notifications.filter((n: any) => n.to_role === 'customer').map((n: any) => n.template)
    expect(templates).toEqual(['APPROVED', 'ACK']) // newest first
  })

  it('a bad draft comes back as a tool error the model can correct, not a crash', async () => {
    const events = await runTurn(
      scriptedModel([
        { tool_calls: [{ name: 'preview_claim', args: { policy_no: 'NOPE-9999', claim_type: 'accident' } }] },
        { text: 'Let me ask for the missing details.' },
      ]),
      false,
    )
    const preview = events.find((e) => e.type === 'tool_result') as { result: any }
    expect(preview.result.error).toBe('INVALID_DRAFT')
    expect(events.at(-1)?.type).toBe('done')
  })

  it('rejects a narrative cause and tells the model to use a canonical category', async () => {
    const result = await executeAgentTool(
      'preview_claim',
      { ...draft, declarations: { ...draft.declarations, cause: 'A scooty crashed on my front bumper' } },
      { confirmed: false },
    )

    expect((result.result as any).error).toBe('INVALID_DRAFT')
    expect((result.result as any).message).toContain('use "collision"')
  })
})

describe('POST /api/agent/chat (the streaming route)', () => {
  it('is disabled without a key and says exactly how to switch it on', async () => {
    process.env.ACKO_LLM_API_KEY = '' // empty key = off, regardless of a local .env file
    const res = await post('/api/agent/chat', { messages: [{ role: 'user', content: 'Hi' }] })
    expect(res.status).toBe(503)
    expect(res.json.error.code).toBe('AGENT_DISABLED')
  })

  it('validates the body before anything else', async () => {
    const res = await post('/api/agent/chat', { messages: [] })
    expect(res.status).toBe(400)
    expect(res.json.error.code).toBe('AGENT_INVALID_REQUEST')
  })
})
