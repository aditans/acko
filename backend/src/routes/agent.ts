import { Router } from 'express'
import { z } from 'zod'
import { agentEnabled, gatewayModel } from '../agent/llm.js'
import { runAgentTurn } from '../agent/loop.js'

/** POST /api/agent/chat — the Level 3 surface (decision #56). One request is one
 *  assistant turn: the backend replays the conversation, runs the tool-loop
 *  against the LLM gateway, and streams every step as NDJSON lines so the UI
 *  shows each tool call the moment it happens. Disabled without a key, so the
 *  product works exactly as before until ACKO_LLM_API_KEY is set. */

export const agentRouter = Router()

const chatSchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(8000) }))
    .min(1)
    .max(80),
  /** True only when the request is the customer pressing "File this claim". */
  confirm: z.boolean().optional(),
})

agentRouter.post('/agent/chat', async (request, response) => {
  const parsed = chatSchema.safeParse(request.body)
  if (!parsed.success) {
    response.status(400).json({
      error: { code: 'AGENT_INVALID_REQUEST', message: 'Body must be { messages: [{role, content}...], confirm? }', details: parsed.error.issues },
    })
    return
  }

  if (!agentEnabled()) {
    response.status(503).json({
      error: {
        code: 'AGENT_DISABLED',
        message: 'The filing assistant is switched off: set ACKO_LLM_API_KEY (see README — Level 3) and restart the backend.',
      },
    })
    return
  }

  response.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-cache',
    'X-Accel-Buffering': 'no',
  })

  try {
    const events = runAgentTurn({
      messages: parsed.data.messages,
      confirmed: parsed.data.confirm === true,
      model: gatewayModel,
    })
    for await (const event of events) {
      response.write(JSON.stringify(event) + '\n')
    }
  } catch {
    // The loop catches its own errors; this is belt-and-braces for a mid-stream failure.
    response.write(JSON.stringify({ type: 'error', message: 'The assistant hit an unexpected error — try again.' }) + '\n')
  }
  response.end()
})
