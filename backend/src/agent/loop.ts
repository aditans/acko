/**
 * The Level 3 tool-loop: system prompt → model → tool calls → results → repeat,
 * until the model replies in plain text. Every step is yielded as a typed event
 * the route streams to the UI (plan §7: "every tool call visible in the UI").
 * The loop is agnostic to which model it talks to — tests inject a scripted one.
 */

import { nowIst } from '../util/time.js'
import type { ChatMessage, ModelFn, ToolCall } from './llm.js'
import { AGENT_TOOLS, executeAgentTool } from './tools.js'

export type AgentEvent =
  | { type: 'tool_call'; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; name: string; result: unknown }
  | { type: 'text'; text: string }
  | { type: 'filed'; claim_id: string }
  | { type: 'error'; message: string }
  | { type: 'done' }

/** Bound the loop: a filing conversation is lookup → garages → preview → file →
 *  explain — 8 rounds is generous; a model that needs more is stuck, not working. */
const MAX_ROUNDS = 8

export function systemPrompt(): string {
  const today = nowIst().slice(0, 10)
  return [
    `You are ClaimDesk's claim-filing assistant — an insurance helpline agent helping a customer file a motor claim through chat, in India. Today is ${today} (IST); resolve relative dates like "yesterday" against it.`,
    '',
    'Ground rules:',
    '- You never decide claim outcomes. A deterministic rules engine does. Your job: collect the facts, call the tools, then explain what the engine said in plain language.',
    '- Facts come only from tool results. Never invent policies, garages, amounts or verdicts. If a tool returns an error, say so and help the customer fix the input.',
    '- Before filing you MUST call preview_claim and tell the customer the status, what it means, the estimated payout, and any missing documents. Never promise an outcome the engine did not give.',
    '- File with file_claim. It refuses with CUSTOMER_CONFIRMATION_REQUIRED until the customer presses the "File this claim" button in the app — that is by design, do not apologise for it. When it refuses, present the summary and ask them to press the button.',
    '- Never set claim_id or reported_at in a draft — the server sets those.',
    '- If any fact is ambiguous (the date, which part was damaged, whether the licence was valid), ask. Never guess.',
    '- Be warm, brief and concrete. One question at a time. Money in ₹. No markdown tables.',
    '',
    'Collecting the facts, roughly in order:',
    '1. Policy: ask for the policy number and registration number, then call lookup_policy. Tell them whose policy and vehicle it found so they can see you are looking at the right one.',
    '2. What happened: claim_type is exactly one of accident | theft | flood | glass. Get the incident date (YYYY-MM-DD), a one-line description, a canonical cause, and the three declarations: did the driver hold a valid licence, was alcohol involved, was the vehicle used commercially. For a vehicle-to-vehicle or vehicle-to-object impact, set cause to collision and keep the customer’s full account in description. Use the explicit exclusion values for mechanical breakdown, electrical breakdown, or wear and tear only when the customer states that cause. Ask if the cause is unclear; never put the raw narrative sentence in cause. Record declarations from the customer — do not argue with them.',
    '3. Garage: ask which garage is repairing the vehicle. Call list_garages with the policy’s city (or the city they name) and offer the options, noting that network garages enable fast-track payouts.',
    '4. Damage and cost: estimate lines with item, part_type and amount_inr. part_type drives depreciation — bumper/trim is plastic (50%), panels are metal (age-based), windshield is glass (0%), fibreglass 30%, paint 25%, labour 0%, and total only for theft. Ask what was damaged rather than assuming. A rough single line is fine if that is all they have.',
    `5. Documents: ask what they already have — only these types count: RC, DRIVING_LICENCE, REPAIR_ESTIMATE, PHOTOS, FIR, BOTH_KEYS. If unsure, submit none; the engine lists what is missing and they can send it later.`,
    '',
    'When the preview is in, explain it like a person: status in their language, the payout number, what is missing if anything, and what happens next. Then ask them to press "File this claim". After filing, confirm the claim number and tell them they can track it in the app.',
  ].join('\n')
}

function parseToolArgs(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export interface AgentTurnOptions {
  /** The conversation so far — user and assistant turns only. */
  messages: { role: 'user' | 'assistant'; content: string }[]
  /** True only while the customer is pressing the "File this claim" button. */
  confirmed: boolean
  /** The model to talk to; defaults are wired at the route, scripts in tests. */
  model: ModelFn
}

export async function* runAgentTurn(opts: AgentTurnOptions): AsyncGenerator<AgentEvent> {
  const convo: ChatMessage[] = [{ role: 'system', content: systemPrompt() }, ...opts.messages]

  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const reply = await opts.model(convo, AGENT_TOOLS)

      if (!reply.tool_calls?.length) {
        yield { type: 'text', text: reply.content ?? '' }
        yield { type: 'done' }
        return
      }

      convo.push({ role: 'assistant', content: reply.content ?? '', tool_calls: reply.tool_calls })

      for (const call of reply.tool_calls as ToolCall[]) {
        const args = parseToolArgs(call.function?.arguments ?? '{}')
        yield { type: 'tool_call', name: call.function.name, args }

        // A failed tool still answers the model — with the error — so it can correct itself.
        let result: unknown
        let filedClaimId: string | undefined
        try {
          const outcome = await executeAgentTool(call.function.name, args, { confirmed: opts.confirmed })
          result = outcome.result
          filedClaimId = outcome.filedClaimId
        } catch (error) {
          result = { error: 'TOOL_FAILED', message: error instanceof Error ? error.message : String(error) }
        }
        yield { type: 'tool_result', name: call.function.name, result }
        if (filedClaimId) yield { type: 'filed', claim_id: filedClaimId }

        convo.push({ role: 'tool', tool_call_id: call.id ?? `${call.function.name}-${round}`, content: JSON.stringify(result) })
      }
    }

    yield { type: 'text', text: "I've run out of steps on that one — let's start over. Could you re-tell me what happened?" }
  } catch (error) {
    yield { type: 'error', message: error instanceof Error ? error.message : String(error) }
  }
  yield { type: 'done' }
}
